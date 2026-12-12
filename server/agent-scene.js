import { createHash, randomUUID } from 'node:crypto'
import { toRichText } from '@tldraw/tlschema'
import { getIndexAbove } from '@tldraw/utils'
import { assetSource, assetIdFromSource } from '../shared/assets.js'
import { validateProject } from '../shared/project.js'
import { requireAsset } from './permissions.js'
import { assetProjectIds } from '../shared/asset-projects.js'
import { fail, text, number } from './validation.js'

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
const stableId = (project, key) => 'shape:nono_' + hash([project, key]).slice(0, 32)
const plainText = record => record.props?.richText?.content?.map(p => p.content?.map(n => n.text || '').join('') || '').join('\n') || ''
export function createAgentScene({ repo, rooms, notify }) {
  const read = canvasId => rooms.get(canvasId).storage.transaction(txn => ({ clock: txn.getClock(), records: [...txn.entries()].map(([, r]) => r) })).result
  const asset = (user, key, canvasId) => {
    const a = requireAsset(repo, user, key)
    // Private files cannot be silently published into a wider team canvas.
    if (a.visibility === 'private' && !assetProjectIds(a).includes(canvasId)) fail(403, '私有素材只能放入其授权画布，请关联项目或重新上传到目标画布', 'SCOPE_DENIED')
    return a
  }
  const scene = (canvasId, projectKey) => {
    const result = read(canvasId)
    const records = projectKey ? result.records.filter(r => r.meta?.nono?.projectKey === projectKey || r.typeName === 'asset') : result.records
    const elements = records.filter(r => r.typeName === 'shape').map(r => ({
      id: r.id, type: r.type, title: ['frame','file-card'].includes(r.type) ? r.props.name : r.meta?.nono?.title || '', text: plainText(r),
      x: r.x, y: r.y, width: r.props.w, height: r.props.h, parentId: r.parentId, locked: r.isLocked,
      assetId: r.type === 'file-card' ? r.props.assetId : assetIdFromSource(result.records.find(a => a.id === r.props.assetId)?.props.src),
      integration: r.meta?.nono || null,
    }))
    return { canvasId, clock: result.clock, elements, records }
  }
  const submit = (user, canvasId, input, idem, build) => {
    if (!input || typeof input !== 'object' || Array.isArray(input)) fail(400, '请求需要 JSON 对象')
    if (input.dryRun !== undefined && typeof input.dryRun !== 'boolean') fail(400, 'dryRun 必须为布尔值')
    if (typeof idem !== 'string' || !/^[A-Za-z0-9_.:-]{8,120}$/.test(idem)) fail(400, '需要 8–120 字符的 Idempotency-Key', 'IDEMPOTENCY_REQUIRED')
    if (!Number.isSafeInteger(input.baseClock) || input.baseClock < 0) fail(400, '需要 scene 返回的 baseClock', 'VERSION_REQUIRED')
    const room = rooms.get(canvasId), db = rooms.database(canvasId)
    const { baseClock: _clock, ...payload } = input
    const fingerprint = hash(payload)
    const result = room.storage.transaction(txn => {
      const prior = db.prepare('SELECT * FROM agent_changes WHERE actor=? AND idem=?').get(user.id, idem)
      if (prior) {
        if (prior.request_hash !== fingerprint) fail(409, '幂等键已经用于另一个请求', 'IDEMPOTENCY_CONFLICT')
        return { ...JSON.parse(prior.response), replayed: true }
      }
      if (txn.getClock() !== input.baseClock) fail(409, '画布已更新，请重新读取后合并修改', 'VERSION_CONFLICT')
      const original = new Map([...txn.entries()].map(([key, r]) => [key, structuredClone(r)]))
      const next = new Map([...original].map(([key, r]) => [key, structuredClone(r)]))
      const summary = { created: [], updated: [], removed: [], unchanged: [] }
      build(next, summary, original)
      const before = {}, after = {}
      for (const key of new Set([...original.keys(), ...next.keys()])) {
        const a = original.get(key), b = next.get(key)
        if (same(a, b)) continue
        if (a?.isLocked) fail(403, '元素已锁定，请先在画布中解锁', 'LOCKED_SHAPE')
        if (b) {
          if (b.typeName === 'shape') {
            if (!next.has(b.parentId)) fail(400, '元素的父节点不存在', 'INVALID_SHAPE')
            if (b.type === 'file-card') asset(user, b.props.assetId, canvasId)
            if (b.type === 'image') {
              const reference = next.get(b.props.assetId)
              const fileId = assetIdFromSource(reference?.props.src)
              if (!fileId) fail(400, '图片缺少有效素材引用', 'ASSET_MISSING')
              asset(user, fileId, canvasId)
            }
          }
          try { rooms.schema.types[b.typeName].validate(b) }
          catch (error) { console.error('Agent shape validation:', b.type || b.typeName, error.message); fail(400, '图形数据不符合当前画布格式', 'INVALID_SHAPE') }
        }
        before[key] = a || null; after[key] = b || null
      }
      const response = { canvasId, ...summary, dryRun: !!input.dryRun, changed: Object.keys(after).length > 0, clock: txn.getClock() }
      if (input.dryRun) return response
      for (const [key, r] of Object.entries(after)) { if (r) txn.set(key, r); else txn.delete(key) }
      response.clock = txn.getClock(); response.changeId = 'chg_' + randomUUID()
      db.prepare('INSERT INTO agent_changes VALUES (?,?,?,?,?,?,?,?)').run(response.changeId, user.id, idem, fingerprint, JSON.stringify(response), JSON.stringify(before), JSON.stringify(after), Date.now())
      return response
    }).result
    if (!input.dryRun && !result.replayed) {
      // The room journal is authoritative if this derived business timestamp cannot be updated.
      try { repo.tx(() => { const c = repo.get('canvases', canvasId); repo.put('canvases', { ...c, updatedAt: Date.now() }); repo.touch() }); notify() } catch (error) { console.error('Agent timestamp update:', error.message) }
    }
    return result
  }
  const pageAndIndex = records => {
    const page = [...records.values()].find(r => r.typeName === 'page')
    if (!page) fail(409, '画布尚未初始化', 'CANVAS_NOT_READY')
    const indexes = [...records.values()].filter(r => r.typeName === 'shape').map(r => r.index).sort()
    return { pageId: page.id, index: getIndexAbove(indexes.at(-1)) }
  }
  const makeShape = (records, options) => {
    const { pageId, index } = pageAndIndex(records)
    const base = { id: options.id || 'shape:' + randomUUID(), typeName: 'shape', type: options.type, x: options.x ?? 0, y: options.y ?? 0, rotation: 0, index, parentId: options.parentId || pageId, isLocked: false, opacity: 1, meta: options.meta || {}, props: {} }
    return base
  }
  const setContent = (records, shape, kind, item, a) => {
    if (kind === 'note') {
      const prior = shape.type === 'text' ? shape.props : {}
      shape.type = 'text'
      shape.props = { color: 'black', size: 'm', font: 'sans', textAlign: 'start', w: 380, scale: 1, autoSize: false, ...prior, richText: toRichText(text(item.body ?? item.text ?? '', '文字', 10000, true)) }
    } else if (kind === 'image') {
      if (a.kind !== 'image') fail(400, '此素材不是图片', 'INVALID_FILE')
      const assetId = 'asset:nono_' + a.id
      records.set(assetId, { id: assetId, typeName: 'asset', type: 'image', meta: {}, props: { name: a.name, src: assetSource(a.id), w: a.w, h: a.h, mimeType: a.type, isAnimated: a.type === 'image/gif' || a.type === 'image/webp' } })
      const scale = Math.min(1, 400 / a.w, 300 / a.h)
      const prior = shape.type === 'image' ? shape.props : {}
      shape.type = 'image'
      shape.props = { w: a.w * scale, h: a.h * scale, playing: true, url: '', crop: null, flipX: false, flipY: false, ...prior, assetId, altText: item.title || a.name }
    } else {
      shape.type = 'file-card'
      shape.props = { w: shape.props.w || 380, h: 120, assetId: a.id, name: item.title || a.name, kind: a.kind, size: a.size }
    }
  }
  const managedFields = shape => shape.type === 'text' ? { richText: shape.props.richText } : shape.type === 'image' ? { assetId: shape.props.assetId } : { assetId: shape.props.assetId, name: shape.props.name }
  const imports = (user, canvasId, input, idem) => {
    const m = validateProject(input.manifest)
    const bindings = input.assets || {}
    return submit(user, canvasId, input, idem, (records, summary) => {
      const projectKey = m.project.key
      const existing = [...records.values()].filter(r => r.typeName === 'shape' && r.meta?.nono?.projectKey === projectKey)
      const existingIds = new Set(existing.map(r => r.id))
      const right = Math.max(0, ...[...records.values()].filter(r => r.typeName === 'shape' && r.parentId.startsWith('page:') && !existingIds.has(r.id)).map(r => r.x + (r.props.w || 400)))
      for (const [sectionIndex, section] of m.sections.entries()) {
        const frameId = stableId(projectKey, 'section:' + section.key)
        let frame = records.get(frameId)
        const items = m.items.filter(i => i.sectionKey === section.key)
        if (!frame) {
          frame = makeShape(records, { id: frameId, type: 'frame', x: right + 80 + sectionIndex * 1000, y: 80, meta: { nono: { projectKey, projectTitle: m.project.title, phase: m.project.phase || 'concept', sectionKey: section.key, kind: 'section', title: section.title, itemCount: items.length } } })
          frame.props = { w: 940, h: Math.max(400, Math.ceil(items.length / 2) * 400 + 80), name: section.title, color: 'black' }
          records.set(frameId, frame)
          summary.created.push({ sectionKey: section.key, shapeId: frameId })
        } else if (frame.type !== 'frame') fail(409, '分区绑定已被修改', 'BINDING_CONFLICT')
        else {
          if (frame.props.name !== section.title && frame.props.name !== frame.meta.nono.title) fail(409, '分区名称已在网页修改，请先拉取合并', 'VERSION_CONFLICT')
          if (frame.props.name !== section.title || frame.meta.nono.title !== section.title || frame.meta.nono.projectTitle !== m.project.title || frame.meta.nono.phase !== (m.project.phase || 'concept')) {
            frame.props.name = section.title; frame.meta.nono.title = section.title; frame.meta.nono.projectTitle = m.project.title; frame.meta.nono.phase = m.project.phase || 'concept'
            summary.updated.push({ sectionKey: section.key, shapeId: frameId })
          }
          const minimumHeight = Math.max(400, Math.ceil(items.length / 2) * 400 + 80)
          if (items.length > (frame.meta.nono.itemCount || 0) && frame.props.h < minimumHeight) frame.props.h = minimumHeight
          frame.meta.nono.itemCount = items.length
        }
        for (const [i, item] of items.entries()) {
          const shapeId = stableId(projectKey, 'item:' + item.key)
          const a = item.kind === 'note' ? null : asset(user, bindings[item.key], canvasId)
          const sourceHash = hash([item.kind, item.title, item.body || '', a?.id || ''])
          let shape = records.get(shapeId)
          if (shape?.meta.nono?.sourceHash === sourceHash) { summary.unchanged.push({ itemKey: item.key, shapeId }); continue }
          const creating = !shape
          const priorFields = shape ? managedFields(shape) : null
          const baseline = shape?.meta.nono?.baseline
          shape ||= makeShape(records, { id: shapeId, type: item.kind === 'note' ? 'text' : item.kind === 'image' ? 'image' : 'file-card', parentId: frameId, x: 40 + (i % 2) * 450, y: 60 + Math.floor(i / 2) * 400 })
          setContent(records, shape, item.kind, item, a)
          const desiredFields = structuredClone(managedFields(shape))
          if (priorFields && baseline) for (const field of Object.keys(desiredFields)) {
            if (!same(priorFields[field], baseline[field])) {
              if (!same(desiredFields[field], baseline[field]) && !same(desiredFields[field], priorFields[field])) fail(409, `「${item.title}」已在网页修改，请先拉取合并`, 'VERSION_CONFLICT')
              if (same(desiredFields[field], baseline[field])) shape.props[field] = priorFields[field]
            }
          }
          if (shape.meta.nono?.sectionKey !== item.sectionKey && shape.parentId === stableId(projectKey, 'section:' + shape.meta.nono?.sectionKey)) shape.parentId = frameId
          shape.meta.nono = { projectKey, itemKey: item.key, sectionKey: item.sectionKey, title: item.title, kind: item.kind, sourceHash, baseline: desiredFields }
          records.set(shapeId, shape)
          summary[creating ? 'created' : 'updated'].push({ itemKey: item.key, shapeId })
        }
      }
    })
  }
  const changes = (user, canvasId, input, idem) => submit(user, canvasId, input, idem, (records, summary) => {
    if (!Array.isArray(input.operations) || !input.operations.length || input.operations.length > 200) fail(400, '每批需要 1–200 个操作', 'INVALID_OPERATIONS')
    for (const op of input.operations) {
      if (!op || typeof op !== 'object') fail(400, '操作格式错误')
      let shape = records.get(op.shapeId)
      if (op.op?.startsWith('insert')) {
        const kind = { insertImage: 'image', insertDocument: 'document', insertNote: 'note' }[op.op]
        if (!kind) fail(400, '不支持此操作', 'INVALID_OPERATION')
        shape = makeShape(records, { type: kind === 'note' ? 'text' : kind === 'image' ? 'image' : 'file-card', x: number(op.x ?? 0, 'x'), y: number(op.y ?? 0, 'y') })
        setContent(records, shape, kind, op, kind === 'note' ? null : asset(user, op.assetId, canvasId))
        records.set(shape.id, shape); summary.created.push({ shapeId: shape.id }); continue
      }
      if (!shape || shape.typeName !== 'shape') fail(404, '元素不存在', 'SHAPE_NOT_FOUND')
      if (op.op === 'removeShape') {
        const remove = new Set([shape.id])
        let changed
        do { changed = false; for (const r of records.values()) if (r.typeName === 'shape' && remove.has(r.parentId) && !remove.has(r.id)) { remove.add(r.id); changed = true } } while (changed)
        if (remove.size > 1 && op.cascade !== true) fail(409, '该元素包含子元素，请显式指定 cascade', 'HAS_CHILDREN')
        for (const r of records.values()) if (r.typeName === 'binding' && (remove.has(r.fromId) || remove.has(r.toId))) remove.add(r.id)
        for (const key of remove) records.delete(key)
        summary.removed.push({ shapeId: shape.id }); continue
      }
      if (op.op === 'moveShape') { shape.x = number(op.x, 'x'); shape.y = number(op.y, 'y') }
      else if (op.op === 'resizeShape') {
        shape.props.w = number(op.width, '宽度', 1, 100000)
        if (shape.type !== 'text') shape.props.h = number(op.height, '高度', 1, 100000)
      } else if (op.op === 'updateText') {
        if (shape.type !== 'text') fail(400, '此元素不是文字')
        shape.props.richText = toRichText(text(op.text, '文字', 10000, true))
      } else if (op.op === 'replaceImage') {
        if (shape.type !== 'image') fail(400, '此元素不是图片')
        setContent(records, shape, 'image', op, asset(user, op.assetId, canvasId))
      } else if (op.op === 'updateStyle') {
        if (!op.style || typeof op.style !== 'object' || Array.isArray(op.style)) fail(400, 'style 格式错误')
        for (const [key, value] of Object.entries(op.style)) {
          if (key === 'opacity') shape.opacity = number(value, key, 0, 1)
          else if (key === 'rotation') shape.rotation = number(value, key, -1000, 1000)
          else if (shape.type === 'text' && ['color', 'size', 'font', 'textAlign'].includes(key)) shape.props[key] = value
          else fail(400, '不允许修改此样式字段')
        }
      } else fail(400, '不支持此操作', 'INVALID_OPERATION')
      records.set(shape.id, shape); summary.updated.push({ shapeId: shape.id })
    }
  })
  const history = canvasId => rooms.database(canvasId).prepare('SELECT id, actor, created_at, response FROM agent_changes ORDER BY created_at DESC LIMIT 100').all().map(r => ({ id: r.id, actor: r.actor, createdAt: r.created_at, ...JSON.parse(r.response) }))
  const getChange = (canvasId, changeId) => {
    const row = rooms.database(canvasId).prepare('SELECT * FROM agent_changes WHERE id=?').get(changeId)
    if (!row) fail(404, '提交不存在')
    return row
  }
  const revert = (user, canvasId, changeId, input, idem) => {
    const row = getChange(canvasId, changeId)
    return submit(user, canvasId, input, idem, (records, summary) => {
      const before = JSON.parse(row.before_json), after = JSON.parse(row.after_json)
      for (const [key, expected] of Object.entries(after)) {
        if (!same(records.get(key), expected)) fail(409, '提交后的元素已被修改，不能直接撤销', 'VERSION_CONFLICT')
        if (before[key]) records.set(key, before[key]); else records.delete(key)
      }
      summary.updated.push({ revertedChangeId: changeId })
    })
  }
  return { scene, imports, changes, history, getChange, revert }
}
