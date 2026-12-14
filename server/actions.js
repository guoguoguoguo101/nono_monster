import { randomBytes, randomUUID } from 'node:crypto'
import { fail, id, text, number, boolean, strings } from './validation.js'
import { requireCanvas, requireAsset, requireOwner } from './permissions.js'
import { assetProjectIds } from '../shared/asset-projects.js'

export function createActions(repo, rooms, revokeUser, lifecycle) {
  const requireAdmin = user => { if (user.account_role !== 'admin') fail(403, '仅管理员可以操作') }
  const record = (collection, key) => {
    const value = repo.get(collection, id(key))
    if (!value) fail(404, '记录不存在')
    return value
  }
  const canvas = (key, user) => requireCanvas(repo, user, key, true)
  const patch = (input, fields) => {
    if (!input || typeof input !== 'object' || Array.isArray(input)) fail(400, '修改内容格式不正确')
    const result = {}
    for (const key of Object.keys(input)) {
      if (!Object.hasOwn(fields, key)) fail(400, `不允许修改 ${key}`)
      result[key] = fields[key](input[key])
    }
    return result
  }
  const own = (user, author) => { if (user.id !== author && user.account_role !== 'admin') fail(403, '只能操作自己的内容') }
  const assetProject = (value, user) => {
    if (value === null) return null
    return canvas(id(value), user).id
  }
  const checkAssetMove = (user, asset, canvasId) => {
    if ((asset.canvasId || null) === canvasId) return
    if (asset.visibility === 'private') own(user, asset.uploader)
    if (rooms.references(asset.id) || repo.list('messages').some(m => m.attach?.includes(asset.id))) fail(409, '素材仍被引用，不能改变归属；请向目标画布重新上传')
    if (asset.sha256 && repo.list('assets').some(a => a.id !== asset.id && a.uploader === asset.uploader && (a.canvasId || null) === canvasId && a.sha256 === asset.sha256)) fail(409, '目标画布已有相同素材，请使用已有素材')
  }
  const handlers = {
    createCanvas(user, a) {
      const c = { id: 'c_' + randomUUID(), title: text(a.title || '未命名项目', '项目名称'), desc: text(a.desc || '', '描述', 2000, true), visibility: 'team', author: user.id, createdAt: Date.now(), updatedAt: Date.now() }
      repo.put('canvases', c)
      return c.id
    },
    updateCanvas(user, a) {
      const c = canvas(a.id, user)
      const p = patch(a.patch, { title: v => text(v, '项目名称'), desc: v => text(v, '描述', 2000, true), starred: boolean })
      repo.put('canvases', { ...c, ...p, updatedAt: Date.now() })
    },
    trashCanvas(user, a) { const c = canvas(a.id, user); if (c.visibility === 'private') requireOwner(user, c); repo.put('canvases', { ...c, trashed: Date.now() }); return { closeRoom: c.id } },
    restoreCanvas(user, a) { const c = requireCanvas(repo, user, a.id, true, true); if (c.visibility === 'private') requireOwner(user, c); delete c.trashed; repo.put('canvases', c) },
    deleteCanvas(user, a) {
      const c = requireCanvas(repo, user, a.id, true, true)
      own(user, c.author)
      if (!c.trashed) fail(409, '请先移到回收站')
      repo.del('canvases', c.id)
      if (c.thumbnailStorage?.key) lifecycle.retire([c.thumbnailStorage.key])
      for (const p of repo.list('comments').filter(p => p.canvasId === c.id)) repo.del('comments', p.id)
      for (const m of repo.list('messages').filter(m => m.channelId === 'c:' + c.id)) repo.del('messages', m.id)
      for (const asset of repo.list('assets').filter(asset => asset.canvasId === c.id || assetProjectIds(asset).includes(c.id))) repo.put('assets', { ...asset, ...(asset.canvasId===c.id?{canvasId:null}:{}), projectIds:assetProjectIds(asset).filter(key=>key!==c.id) })
      // Files remain in the library; deleting a project must not destroy shared assets.
      return { removeRoom: c.id }
    },
    updateAsset(user, a) {
      const asset = requireAsset(repo, user, a.id)
      if (asset.canvasId) requireCanvas(repo, user, asset.canvasId, true, Object.keys(a.patch || {}).every(key => key === 'canvasId'))
      else if (asset.visibility === 'private') own(user, asset.uploader)
      const p = patch(a.patch, { name: v => text(v, '文件名', 255), tags: v => strings(v, 30), starred: boolean, canvasId: v => assetProject(v, user) })
      if (Object.hasOwn(p, 'canvasId')) { checkAssetMove(user, asset, p.canvasId); p.projectIds = p.canvasId ? [p.canvasId] : [] }
      repo.put('assets', { ...asset, ...p })
    },
    setAssetProjects(user, a) {
      const ids = [...new Set(strings(a.ids, 100).map(id))], projectIds = [...new Set(strings(a.projectIds, 30).map(key => canvas(key, user).id))]
      const assets = ids.map(key => { const asset = requireAsset(repo, user, key); own(user, asset.uploader); return asset })
      for (const asset of assets) repo.put('assets', { ...asset, projectIds })
    },
    setAssetsProject(user, a) {
      const canvasId = assetProject(a.canvasId, user)
      const assets = strings(a.ids, 100).map(key => {
        const asset = requireAsset(repo, user, id(key))
        if (asset.canvasId) requireCanvas(repo, user, asset.canvasId, true, true)
        else if (asset.visibility === 'private') own(user, asset.uploader)
        checkAssetMove(user, asset, canvasId)
        return asset
      })
      if (!assets.length) fail(400, '请先选择素材')
      for (const asset of assets) repo.put('assets', { ...asset, canvasId, projectIds: canvasId ? [canvasId] : [] })
    },
    removeAssets(user, a) { return lifecycle.trash(user, a.ids) },
    restoreAssets(user, a) { return lifecycle.restore(user, a.ids) },
    deleteAssets(user, a) { return lifecycle.purge(user, a.ids) },
    addPin(user, a) {
      canvas(a.canvasId, user)
      const time = Date.now()
      const general = a.scope === 'canvas'
      const anchor = general ? { scope: 'canvas' } : { x: number(a.x, '横坐标'), y: number(a.y, '纵坐标') }
      const thread = general ? [{ id: 'r_' + randomUUID(), user: user.id, text: text(a.text, '评论', 10000), time }] : []
      const pin = { id: 'p_' + randomUUID(), canvasId: a.canvasId, ...anchor, author: user.id, resolved: false, createdAt: time, thread }
      repo.put('comments', pin)
      return pin.id
    },
    updatePin(user, a) {
      const pin = record('comments', a.id); canvas(pin.canvasId, user)
      repo.put('comments', { ...pin, ...patch(a.patch, { resolved: boolean }) })
    },
    deletePin(user, a) { const pin = record('comments', a.id); canvas(pin.canvasId, user); own(user, pin.author); repo.del('comments', pin.id) },
    replyPin(user, a) {
      const pin = record('comments', a.id); canvas(pin.canvasId, user)
      pin.thread.push({ id: 'r_' + randomUUID(), user: user.id, text: text(a.text, '回复', 10000), time: Date.now() })
      repo.put('comments', pin)
      return pin.id
    },
    sendMessage(user, a) {
      const channelId = text(a.channelId, '频道', 100)
      if (channelId !== 'general') {
        if (!channelId.startsWith('c:')) fail(400, '无效的频道')
        canvas(channelId.slice(2), user)
      }
      const content = text(a.text || '', '消息', 10000, true)
      const attach = strings(a.attach || [], 20).map(id)
      for (const key of attach) requireAsset(repo, user, key)
      if (!content && !attach.length) fail(400, '消息不能为空')
      repo.put('messages', { id: 'm_' + randomUUID(), channelId, user: user.id, text: content, attach, time: Date.now(), reactions: {} })
    },
    deleteMessage(user, a) { const m = record('messages', a.id); if (m.channelId !== 'general') canvas(m.channelId.slice(2), user); own(user, m.user); repo.del('messages', m.id) },
    toggleReaction(user, a) {
      const m = record('messages', a.id)
      if (m.channelId !== 'general') canvas(m.channelId.slice(2), user)
      const emoji = text(a.emoji, '表情', 20)
      if (!['👍', '❤️', '🔥'].includes(emoji)) fail(400, '无效的表情')
      const users = m.reactions[emoji] || []
      const next = users.includes(user.id) ? users.filter(u => u !== user.id) : [...users, user.id]
      if (next.length) m.reactions[emoji] = next
      else delete m.reactions[emoji]
      repo.put('messages', m)
    },
    updateMember(user, a) {
      const key = id(a.id)
      if (key !== user.id) requireAdmin(user)
      if (!repo.db.prepare('SELECT id FROM users WHERE id=?').get(key)) fail(404, '成员不存在')
      const p = patch(a.patch, { name: v => text(v, '昵称', 40), role: v => text(v, '职责', 80, true), color: v => { if (!/^#[0-9a-f]{6}$/i.test(v)) fail(400, '颜色格式不正确'); return v } })
      const member = repo.members().find(u => u.id === key)
      repo.db.prepare('UPDATE users SET name=?, role=?, color=? WHERE id=?').run(p.name ?? member.name, p.role ?? member.role, p.color ?? member.color, key)
    },
    removeMember(user, a) {
      requireAdmin(user)
      const key = id(a.id)
      if (key === user.id) fail(400, '不能移除自己')
      const target = repo.db.prepare('SELECT * FROM users WHERE id=?').get(key)
      if (!target) fail(404, '成员不存在')
      if (target.account_role === 'admin') fail(403, '不能移除管理员')
      repo.db.prepare('DELETE FROM users WHERE id=?').run(key)
      return { revokeUser: key }
    },
    rotateInvite(user) { requireAdmin(user); repo.setSetting('invite', randomBytes(18).toString('hex')) },
  }
  return (user, input) => {
    if (!input || !Object.hasOwn(handlers, input.action)) fail(400, '不支持的操作')
    const result = repo.tx(() => {
      const value = handlers[input.action](user, input)
      repo.touch()
      return value ?? true
    })
    if (result?.closeRoom) rooms.close(result.closeRoom)
    if (result?.removeRoom) rooms.remove(result.removeRoom)
    if (result?.revokeUser) revokeUser(result.revokeUser)
    if (result?.purgeAssets || result?.removeRoom) lifecycle.flush()
    return result
  }
}
