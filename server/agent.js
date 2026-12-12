import { Router } from 'express'
import { randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'
import path from 'node:path'
import { fail, id, text, strings } from './validation.js'
import { canCanvas, canAsset, requireCanvas, requireAsset, requireOwner } from './permissions.js'
import { createAgentScene } from './agent-scene.js'
import { storeAgentAsset } from './agent-assets.js'
import { assetProjectIds } from '../shared/asset-projects.js'
import { cloudAssetUrl } from './object-storage.js'

export function createAgentRouter({ repo, rooms, tokens, upload, uploads, assetThumbs, lifecycle, storage, directUploads, notify, revokeUser }) {
  const router = Router()
  const domain = createAgentScene({ repo, rooms, notify })
  router.use(tokens.authenticate)
  router.use((req, res, next) => {
    if (['POST','PUT','PATCH'].includes(req.method) && !req.is('multipart/form-data') && (!req.body || typeof req.body !== 'object' || Array.isArray(req.body))) fail(400, '请求需要 JSON 对象')
    next()
  })
  const target = (req, write = false, trash = false) => {
    const key = id(req.params.id)
    tokens.scope(req, write ? 'canvas:write' : 'canvas:read', key)
    return requireCanvas(repo, req.user, key, write, trash)
  }
  const url = (req, key) => `${process.env.APP_ORIGIN || `${req.protocol}://${req.get('host')}`}/#/c/${encodeURIComponent(key)}`
  const result = (req, value) => ({ ...value, canvasUrl: url(req, value.canvasId) })
  const allowedAsset = (req, key, permission, includeTrash = false) => {
    const asset = requireAsset(repo, req.user, key, includeTrash)
    tokens.scope(req, permission)
    if (req.apiToken.canvasIds) {
      const projects = assetProjectIds(asset)
      const write = permission === 'assets:write'
      if (!projects.length || (write ? projects.some(id => !req.apiToken.canvasIds.includes(id)) : !projects.some(id => req.apiToken.canvasIds.includes(id)))) fail(403, 'Token 不允许操作此素材的项目范围', 'SCOPE_DENIED')
      if (write && rooms.assetLinks([asset.id]).some(link => !req.apiToken.canvasIds.includes(link.canvas.id))) fail(403, '素材在其他项目中使用，请使用覆盖这些项目的 Token', 'SCOPE_DENIED')
    }
    return asset
  }
  router.get('/capabilities', (req, res) => res.json({ version: 1, storageMode: storage ? 'cos' : 'local', manifestVersions: [1], itemKinds: ['note', 'image', 'document'], maxItems: 200, maxUploadBytes: upload.agentMaxBytes, operations: ['insertImage','insertDocument','insertNote','replaceImage','updateText','moveShape','resizeShape','updateStyle','removeShape'], scopes: req.apiToken.scopes }))
  const uploadOptions = req => ({ client: req.apiToken.id, visibility: 'private', authorize: canvasId => {
    tokens.ensureCurrent(req); tokens.scope(req, 'assets:write', canvasId)
    if (req.apiToken.canvasIds && !canvasId) fail(403, '需要指定授权画布', 'SCOPE_DENIED')
  } })
  router.post('/uploads', (req, res) => res.status(201).json(directUploads.prepare(req.user, { ...req.body, source: 'canvas' }, uploadOptions(req))))
  router.post('/uploads/:uploadId/complete', async (req, res) => {
    const result = await directUploads.complete(req.user, req.params.uploadId, uploadOptions(req))
    res.status(result.reused ? 200 : 201).json(result)
  })
  router.delete('/uploads/:uploadId', async (req, res) => res.json(await directUploads.cancel(req.user, req.params.uploadId, uploadOptions(req))))
  router.get('/me', (req, res) => res.json({ id: req.user.id, username: req.user.username, name: req.user.name, token: req.apiToken }))
  router.get('/canvases', (req, res) => {
    tokens.scope(req, 'canvas:read')
    res.json({ canvases: repo.list('canvases').filter(c => canCanvas(req.user, c) && (!req.apiToken.canvasIds || req.apiToken.canvasIds.includes(c.id)) && (req.query.trash === 'true' ? !!c.trashed : !c.trashed) && (!req.query.q || c.title.toLowerCase().includes(String(req.query.q).toLowerCase()))) })
  })
  router.post('/canvases', (req, res) => {
    tokens.scope(req, 'canvas:create')
    if (req.apiToken.canvasIds) fail(403, '限定画布的 Token 不能创建新画布', 'SCOPE_DENIED')
    const visibility = req.body.visibility ?? 'private'
    if (!['private', 'team'].includes(visibility)) fail(400, '无效的可见范围')
    const canvas = { id: 'c_' + randomUUID(), title: text(req.body.title || '未命名项目', '标题'), desc: text(req.body.desc || '', '说明', 2000, true), visibility, author: req.user.id, collaborators: {}, createdAt: Date.now(), updatedAt: Date.now() }
    repo.tx(() => { repo.put('canvases', canvas); repo.touch() }); notify()
    res.status(201).json({ canvas, canvasId: canvas.id, canvasUrl: url(req, canvas.id) })
  })
  router.get('/canvases/:id', (req, res) => res.json({ canvas: target(req, false, true), canvasUrl: url(req, req.params.id) }))
  router.patch('/canvases/:id', (req, res) => {
    const canvas = target(req, true)
    const allowed = ['title', 'desc']
    if (!req.body || Object.keys(req.body).some(k => !allowed.includes(k))) fail(400, '不允许修改这些字段')
    const next = { ...canvas, updatedAt: Date.now() }
    if (Object.hasOwn(req.body, 'title')) next.title = text(req.body.title, '标题')
    if (Object.hasOwn(req.body, 'desc')) next.desc = text(req.body.desc, '说明', 2000, true)
    repo.tx(() => { repo.put('canvases', next); repo.touch() }); notify(); res.json({ canvas: next })
  })
  router.post('/canvases/:id/trash', (req, res) => {
    const c = target(req, true); requireOwner(req.user, c)
    repo.tx(() => { repo.put('canvases', { ...c, trashed: Date.now() }); repo.touch() }); rooms.close(c.id); notify(); res.json({ ok: true })
  })
  router.post('/canvases/:id/restore', (req, res) => {
    const c = target(req, true, true); requireOwner(req.user, c); delete c.trashed
    repo.tx(() => { repo.put('canvases', c); repo.touch() }); notify(); res.json({ canvas: c })
  })
  router.delete('/canvases/:id', (req, res) => {
    const c = target(req, true, true); requireOwner(req.user, c)
    if (!c.trashed) fail(409, '永久删除前请先移入回收站')
    repo.tx(() => {
      repo.del('canvases', c.id)
      if (c.thumbnailStorage?.key) lifecycle.retire([c.thumbnailStorage.key])
      for (const p of repo.list('comments').filter(p => p.canvasId === c.id)) repo.del('comments', p.id)
      for (const m of repo.list('messages').filter(m => m.channelId === 'c:' + c.id)) repo.del('messages', m.id)
      repo.touch()
    })
    rooms.remove(c.id); lifecycle.flush(); notify(); res.json({ ok: true })
  })
  router.get('/canvases/:id/members', (req, res) => { const c = target(req); res.json({ owner: c.author, visibility: c.visibility || 'team', collaborators: c.collaborators || {} }) })
  router.put('/canvases/:id/members/:userId', (req, res) => {
    const c = target(req, true); requireOwner(req.user, c)
    const userId = id(req.params.userId), role = req.body.role
    if (!repo.members().some(m => m.id === userId) || userId === c.author || !['viewer', 'editor'].includes(role)) fail(400, '无效的成员或权限')
    repo.tx(() => { repo.put('canvases', { ...c, collaborators: { ...c.collaborators, [userId]: role } }); repo.touch() }); revokeUser(userId); notify(); res.json({ ok: true })
  })
  router.delete('/canvases/:id/members/:userId', (req, res) => {
    const c = target(req, true); requireOwner(req.user, c)
    const userId = id(req.params.userId), collaborators = { ...c.collaborators }; delete collaborators[userId]
    repo.tx(() => { repo.put('canvases', { ...c, collaborators }); repo.touch() }); revokeUser(userId); notify(); res.json({ ok: true })
  })
  router.get('/canvases/:id/scene', (req, res) => { const c = target(req); res.json(result(req, domain.scene(c.id, req.query.projectKey))) })
  router.post('/canvases/:id/imports', (req, res) => { const c = target(req, true); res.json(result(req, domain.imports(req.user, c.id, req.body, req.get('Idempotency-Key')))) })
  router.post('/canvases/:id/changes', (req, res) => { const c = target(req, true); res.json(result(req, domain.changes(req.user, c.id, req.body, req.get('Idempotency-Key')))) })
  router.get('/canvases/:id/changes', (req, res) => { const c = target(req); res.json({ changes: domain.history(c.id) }) })
  router.get('/canvases/:id/changes/:changeId', (req, res) => { const c = target(req); res.json(result(req, JSON.parse(domain.getChange(c.id, req.params.changeId).response))) })
  router.post('/canvases/:id/changes/:changeId/revert', (req, res) => { const c = target(req, true); res.json(result(req, domain.revert(req.user, c.id, req.params.changeId, req.body, req.get('Idempotency-Key')))) })
  router.get('/assets', (req, res) => {
    tokens.scope(req, 'assets:read', req.query.canvasId)
    res.json({ assets: repo.list('assets').filter(a => (req.query.trash === 'true' ? !!a.trashed : !a.trashed) && canAsset(repo, req.user, a) && (!req.query.canvasId || assetProjectIds(a).includes(req.query.canvasId)) && (!req.apiToken.canvasIds || assetProjectIds(a).some(id => req.apiToken.canvasIds.includes(id)))) })
  })
  router.post('/assets', (req, res, next) => { tokens.scope(req, 'assets:write'); next() }, upload.single('file'), async (req, res) => {
    try {
      const canvasId = req.body.canvasId ? id(req.body.canvasId) : null
      tokens.scope(req, 'assets:write', canvasId)
      if (req.apiToken.canvasIds && !canvasId) fail(403, '需要指定授权画布', 'SCOPE_DENIED')
      if (canvasId) requireCanvas(repo, req.user, canvasId, true)
      const authorize = () => { tokens.ensureCurrent(req); tokens.scope(req, 'assets:write', canvasId); if (canvasId) requireCanvas(repo, req.user, canvasId, true) }
      const result = await storeAgentAsset({ repo, uploads, storage, file: req.file, user: req.user, canvasId, suppliedHash: req.body.sha256, suppliedName: req.body.name, authorize })
      notify(); res.status(result.reused ? 200 : 201).json(result)
    } catch (error) { if (req.file) rmSync(req.file.path, { force: true }); throw error }
  })
  router.get('/assets/:assetId', (req, res) => res.json({ asset: allowedAsset(req, id(req.params.assetId), 'assets:read', true) }))
  router.patch('/assets/:assetId', (req, res) => {
    const asset = allowedAsset(req, id(req.params.assetId), 'assets:write')
    if (asset.uploader !== req.user.id && req.user.account_role !== 'admin') fail(403, '仅上传者或管理员可以修改素材项目与标签')
    if (Object.keys(req.body).some(key=>!['name','tags','projectIds'].includes(key))) fail(400, '不允许修改这些字段')
    const patch = {}
    if (req.body.name !== undefined) patch.name = text(req.body.name, '素材名称', 255)
    if (req.body.tags !== undefined) patch.tags = [...new Set(strings(req.body.tags,30))]
    if (req.body.projectIds !== undefined) {
      patch.projectIds = [...new Set(strings(req.body.projectIds,30).map(key=>requireCanvas(repo,req.user,key,true).id))]
      if (req.apiToken.canvasIds && patch.projectIds.some(key=>!req.apiToken.canvasIds.includes(key))) fail(403,'Token 没有目标项目的操作权限','SCOPE_DENIED')
    }
    const next = {...asset,...patch}
    repo.tx(()=>{repo.put('assets',next);repo.touch()});notify();res.json({asset:next})
  })
  router.get('/assets/:assetId/content', async (req, res) => {
    const a = allowedAsset(req, id(req.params.assetId), 'assets:read')
    const url = await cloudAssetUrl(storage, a, { method: req.method, download: true })
    if (url) { res.setHeader('Cache-Control', 'private, no-store'); return res.redirect(302, url) }
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'")
    res.attachment(a.name); res.setHeader('Content-Type', a.type)
    res.sendFile(path.join(uploads, a.id), { dotfiles: 'allow' })
  })
  router.delete('/assets/:assetId', (req, res) => {
    const a = allowedAsset(req, id(req.params.assetId), 'assets:write', true)
    const result = repo.tx(() => { const result = lifecycle.trash(req.user, [a.id]); repo.touch(); return result }); notify(); res.json({ ok: true, ...result })
  })
  router.post('/assets/:assetId/restore', (req, res) => {
    const a = allowedAsset(req, id(req.params.assetId), 'assets:write', true)
    repo.tx(() => { lifecycle.restore(req.user, [a.id]); repo.touch() }); notify(); res.json({ ok: true })
  })
  router.delete('/assets/:assetId/permanent', (req, res) => {
    const a = allowedAsset(req, id(req.params.assetId), 'assets:write', true)
    repo.tx(() => { lifecycle.purge(req.user, [a.id]); repo.touch() }); lifecycle.flush(); notify(); res.json({ ok: true })
  })
  router.use((req, res) => res.status(404).json({ code: 'NOT_FOUND', error: 'Agent API 不存在', requestId: req.requestId, retryable: false }))
  return router
}
