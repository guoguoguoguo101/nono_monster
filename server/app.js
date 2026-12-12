import express from 'express'
import multer from 'multer'
import { WebSocketServer } from 'ws'
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { mkdirSync, renameSync, rmSync, existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { openDatabase } from './db.js'
import { createAuth } from './auth.js'
import { createRooms } from './rooms.js'
import { createActions } from './actions.js'
import { fail, id, text, number } from './validation.js'
import { canCanvas, requireCanvas, requireAsset } from './permissions.js'
import { createTokens } from './tokens.js'
import { createAgentRouter } from './agent.js'
import { createImageVariants, readImageDimensions } from './image-variants.js'
import { createAssetLifecycle } from './asset-lifecycle.js'
import { createCosStorage, cloudAssetUrl, originalObjectKey } from './object-storage.js'
import { createDirectUploads } from './direct-uploads.js'

const root = fileURLToPath(new URL('../', import.meta.url))
const inlineTypes = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/bmp', 'application/pdf', 'video/mp4', 'video/webm', 'video/ogg', 'model/gltf-binary'])
const kindOf = (name, type) => type.startsWith('image/') ? 'image' : type === 'application/pdf' || /\.pdf$/i.test(name) ? 'pdf' : /\.glb$/i.test(name) ? 'model' : type.startsWith('video/') ? 'video' : /\.(docx?|xlsx?|pptx?|txt|md|csv)$/i.test(name) ? 'doc' : 'other'

export function createApplication(options = {}) {
  const dataDir = path.resolve(options.dataDir || process.env.DATA_DIR || path.join(root, 'data'))
  const uploads = path.join(dataDir, 'uploads'), thumbs = path.join(dataDir, 'thumbnails'), tmp = path.join(dataDir, 'tmp')
  const assetThumbs = path.join(dataDir, 'asset-previews')
  for (const dir of [uploads, thumbs, tmp, assetThumbs]) mkdirSync(dir, { recursive: true })
  const repo = openDatabase(dataDir)
  const storage = options.objectStorage === undefined ? createCosStorage() : options.objectStorage
  const app = express()
  app.disable('x-powered-by')
  const auth = createAuth(repo, { secureCookies: options.secureCookies ?? process.env.COOKIE_SECURE === 'true' })
  const tokens = createTokens(repo)
  const server = createServer(app)
  server.requestTimeout = 15 * 60 * 1000
  const streams = new Set(), sockets = new Set()
  const broadcast = () => { for (const entry of streams) entry.res.write(`data: ${repo.setting('revision')}\n\n`) }
  const imageVariants = createImageVariants({ repo, uploads, directory: assetThumbs, tmp, notify: broadcast })
  const revokeUser = userId => {
    for (const entry of streams) if (entry.userId === userId) entry.res.end()
    for (const socket of sockets) if (socket.userId === userId) socket.close(1008, 'Session revoked')
  }
  const rooms = createRooms(dataDir, repo, broadcast)
  const lifecycle = createAssetLifecycle({ repo, rooms, uploads, assetThumbs, storage })
  lifecycle.flush()
  const action = createActions(repo, rooms, revokeUser, lifecycle)
  const limiter = new Map()
  const maxUploadBytes = options.maxUploadBytes || Number(process.env.MAX_UPLOAD_MB || 100) * 1024 * 1024
  const directUploads = createDirectUploads({ repo, storage, maxBytes: maxUploadBytes, notify: broadcast })
  const redirectCloud = async (req, res, asset, variant) => {
    const url = await cloudAssetUrl(storage, asset, { variant, method: req.method, download: req.query.download !== undefined })
    if (!url) return false
    res.setHeader('Cache-Control', 'private, no-store'); res.vary('Cookie'); res.redirect(302, url)
    return true
  }
  const upload = multer({ dest: tmp, limits: { fileSize: maxUploadBytes, files: 1, fields: 8, fieldSize: 4096 } })
  upload.agentMaxBytes = maxUploadBytes
  const thumbUpload = multer({ dest: tmp, limits: { fileSize: 2 * 1024 * 1024, files: 1, fields: 0 } })
  const sameOrigin = req => {
    if (!req.headers.origin) return !req.headers['sec-fetch-site'] || req.headers['sec-fetch-site'] !== 'cross-site'
    try { return new URL(req.headers.origin).host === req.headers.host || req.headers.origin === process.env.APP_ORIGIN }
    catch { return false }
  }
  app.use((req, res, next) => {
    req.requestId = randomUUID()
    res.setHeader('X-Request-Id', req.requestId)
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('X-Frame-Options', 'SAMEORIGIN')
    res.setHeader('Referrer-Policy', 'same-origin')
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !sameOrigin(req)) return res.status(403).json({ error: '请求来源不允许' })
    if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store')
    next()
  })
  app.use(express.json({ limit: '256kb' }))
  app.get('/api/health', (req, res) => res.json({ ok: true }))
  app.get('/favicon.ico', (req, res) => res.sendStatus(204))
  app.get('/api/auth', (req, res) => res.json({ setupRequired: !repo.members().length, authenticated: !!auth.lookup(req), registrationRequiresInvite: process.env.ALLOW_PUBLIC_REGISTRATION !== 'true', storageMode: storage ? 'cos' : 'local', maxUploadBytes, tldrawLicenseKey: options.tldrawLicenseKey ?? process.env.TLDRAW_LICENSE_KEY ?? '' }))
  app.post(['/api/setup', '/api/login', '/api/register'], async (req, res) => {
    const key = req.socket.remoteAddress || 'local'
    const bucket = limiter.get(key) || { count: 0, until: Date.now() + 60000 }
    if (bucket.until < Date.now()) { bucket.count = 0; bucket.until = Date.now() + 60000 }
    if (++bucket.count > 15) fail(429, '尝试次数过多，请一分钟后重试')
    limiter.set(key, bucket)
    const user = req.path === '/api/login' ? await auth.login(req.body || {}) : await auth.createUser(req.body || {}, req.path === '/api/setup')
    auth.start(user, res)
    broadcast()
    res.json({ ...repo.state(user.id), ...(user.agentToken ? { agentToken: user.agentToken } : {}) })
  })
  app.use('/api/v1', createAgentRouter({ repo, rooms, tokens, upload, uploads, assetThumbs, lifecycle, storage, directUploads, notify: broadcast, revokeUser }))
  app.get('/agent-guide.md', (req, res) => res.type('text/markdown; charset=utf-8').sendFile(path.join(root, 'docs', 'AGENT_CLI.md')))
  app.get('/downloads/nonomonster-cli.tgz', (req, res) => res.download(path.join(root, 'downloads', 'nonomonster-cli.tgz')))
  app.use('/api', auth.requireUser)
  app.get('/api/tokens', (req, res) => res.json({ tokens: tokens.list(req.user.id) }))
  app.post('/api/tokens', (req, res) => res.status(201).json(tokens.issue(req.user.id, req.body)))
  app.delete('/api/tokens/:id', (req, res) => { tokens.revoke(req.user.id, id(req.params.id)); res.json({ ok: true }) })
  app.post('/api/logout', (req, res) => {
    auth.logout(req, res)
    // Close only this session, other devices stay signed in.
    for (const entry of streams) if (entry.token === req.user.token) entry.res.end()
    for (const socket of sockets) if (socket.sessionToken === req.user.token) socket.close(1008, 'Signed out')
    res.json({ ok: true })
  })
  app.get('/api/state', (req, res) => res.json(repo.state(req.user.id)))
  const browserUploadAuth = req => () => { req.user = auth.lookup(req); if (!req.user) fail(401, '登录已失效') }
  app.post('/api/uploads', (req, res) => res.status(201).json(directUploads.prepare(req.user, req.body || {})))
  app.post('/api/uploads/:uploadId/complete', async (req, res) => {
    const result = await directUploads.complete(req.user, req.params.uploadId, { authorize: browserUploadAuth(req) })
    res.status(result.reused ? 200 : 201).json({ ...result, state: repo.state(req.user.id) })
  })
  app.delete('/api/uploads/:uploadId', async (req, res) => res.json(await directUploads.cancel(req.user, req.params.uploadId)))
  app.post('/api/assets/references', (req, res) => res.json(lifecycle.references(req.user, req.body?.ids)))
  app.get('/api/files/:id/references', (req, res) => res.json(lifecycle.references(req.user, [id(req.params.id)])))
  app.get('/api/invite', (req, res) => {
    if (req.user.account_role !== 'admin') fail(403, '仅管理员可以查看邀请码')
    res.json({ code: repo.setting('invite') })
  })
  app.get('/api/events', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream')
    res.setHeader('X-Accel-Buffering', 'no')
    res.flushHeaders()
    const entry = { res, userId: req.user.id, token: req.user.token, req }
    streams.add(entry)
    res.write(`data: ${repo.setting('revision')}\n\n`)
    req.on('close', () => streams.delete(entry))
  })
  app.post('/api/actions', (req, res) => {
    const result = action(req.user, req.body)
    if (result?.removeFiles) for (const key of result.removeFiles) {
      rmSync(path.join(uploads, key), { force: true })
      rmSync(path.join(assetThumbs, key), { force: true })
      rmSync(path.join(assetThumbs, key + '.preview'), { force: true })
    }
    if (result?.removeRoom) rmSync(path.join(thumbs, result.removeRoom), { force: true })
    broadcast()
    res.json({ result, state: repo.state(req.user.id) })
  })
  app.post('/api/files', upload.single('file'), async (req, res) => {
    const file = req.file
    if (!file) fail(400, '请选择文件')
    let destination, cloudKey
    try {
      req.user = auth.lookup(req)
      if (!req.user) fail(401, '登录已失效')
      const fileId = 'f_' + randomUUID()
      const name = text(req.body.name || file.originalname, '文件名', 255)
      if (/\.gltf$/i.test(name)) fail(400, '3D 模型请上传单文件 .glb 格式')
      const suppliedType = text(req.body.type || file.mimetype || 'application/octet-stream', '文件类型', 100)
      const type = /\.pdf$/i.test(name) ? 'application/pdf' : /\.glb$/i.test(name) ? 'model/gltf-binary' : inlineTypes.has(suppliedType) ? suppliedType : 'application/octet-stream'
      const source = req.body.source || 'library'
      if (!['library', 'canvas', 'chat'].includes(source)) fail(400, '无效的来源')
      const canvasId = req.body.canvasId ? id(req.body.canvasId) : null
      if (canvasId) {
        requireCanvas(repo, req.user, canvasId, true)
      }
      const meta = { id: fileId, name, type, kind: kindOf(name, type), size: file.size, source, canvasId, tags: [], uploader: req.user.id, createdAt: Date.now() }
      if (meta.kind === 'image') {
        // The uploaded image is authoritative. Older tabs may send empty, NaN or stale dimensions.
        Object.assign(meta, await readImageDimensions(file.path))
      }
      req.user = auth.lookup(req)
      if (!req.user) fail(401, '登录已失效')
      if (canvasId) requireCanvas(repo, req.user, canvasId, true)
      if (req.aborted || res.destroyed) fail(499, '已取消上传')
      destination = path.join(uploads, fileId)
      renameSync(file.path, destination)
      if (storage) {
        const key = originalObjectKey(meta)
        cloudKey = key
        await storage.putFile(key, destination, meta.type)
        meta.storage = { provider: 'cos', bucket: storage.bucket, region: storage.region, key }
        req.user = auth.lookup(req)
        if (!req.user) fail(401, '登录已失效')
        if (canvasId) requireCanvas(repo, req.user, canvasId, true)
        if (meta.kind === 'image') Object.assign(meta, { thumbAt: meta.createdAt, previewAt: meta.createdAt, previewType: 'image/webp' })
      }
      repo.tx(() => { repo.put('assets', meta); repo.touch() })
      if (storage) rmSync(destination, { force: true })
      broadcast()
      res.status(201).json({ asset: meta, state: repo.state(req.user.id) })
    } catch (error) {
      rmSync(file.path, { force: true })
      if (destination) rmSync(destination, { force: true })
      if (cloudKey) await storage.remove([cloudKey]).catch(() => {})
      throw error
    }
  })
  app.get('/api/files/:id', async (req, res) => {
    const key = id(req.params.id)
    const asset = requireAsset(repo, req.user, key)
    if (await redirectCloud(req, res, asset)) return
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'")
    if (req.query.download !== undefined || !inlineTypes.has(asset.type)) res.attachment(asset.name)
    else res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(asset.name)}`)
    res.setHeader('Content-Type', asset.type)
    // Store bytes privately, but recheck authentication and permissions before every 304.
    res.setHeader('Cache-Control', 'private, no-cache')
    res.vary('Cookie')
    res.sendFile(path.join(uploads, key), { dotfiles: 'allow' })
  })
  app.post('/api/files/:id/thumbnail', thumbUpload.single('file'), async (req, res) => {
    if (!req.file) fail(400, '请选择预览图')
    let uploadedKey, retiredKey, committed = false
    try {
      req.user = auth.lookup(req)
      if (!req.user) fail(401, '登录已失效')
      const asset = requireAsset(repo, req.user, id(req.params.id))
      if (!['model', 'image'].includes(asset.kind)) fail(400, '仅图片和 3D 模型支持此预览图')
      if (req.user.id !== asset.uploader && req.user.account_role !== 'admin') fail(403, '仅上传者或管理员可以设置预览图')
      const bytes = readFileSync(req.file.path)
      if (bytes.length > 512 * 1024 || bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff || bytes.at(-2) !== 0xff || bytes.at(-1) !== 0xd9) fail(400, '预览图须为 512 KB 以内的 JPEG')
      const next = { ...asset, thumbAt: Math.max(Date.now(), (asset.thumbAt || 0) + 1) }
      if (storage && asset.storage?.provider === 'cos') {
        const key = `assets/${asset.id}/thumbnail-${randomUUID()}.jpg`
        uploadedKey = key
        await storage.putFile(key, req.file.path, 'image/jpeg')
        req.user = auth.lookup(req); if (!req.user) fail(401, '登录已失效')
        const current = requireAsset(repo, req.user, asset.id)
        Object.assign(next, current, { thumbAt: next.thumbAt, storage: { ...current.storage, thumbnailKey: key } })
        retiredKey = current.storage.thumbnailKey
      } else renameSync(req.file.path, path.join(assetThumbs, asset.id))
      repo.tx(() => { repo.put('assets', next); if (retiredKey) lifecycle.retire([retiredKey]); repo.touch() })
      committed = true
      broadcast(); res.json({ asset: next, state: repo.state(req.user.id) })
    } finally {
      rmSync(req.file.path, { force: true })
      if (uploadedKey && !committed) { lifecycle.retire([uploadedKey]); lifecycle.flush() }
    }
  })
  app.get('/api/files/:id/thumbnail', async (req, res) => {
    let asset = requireAsset(repo, req.user, id(req.params.id), true)
    if (await redirectCloud(req, res, asset, 'thumbnail')) return
    if (asset.trashed) {
      if (!asset.thumbAt || !existsSync(path.join(assetThumbs, asset.id))) return res.sendStatus(404)
      res.setHeader('Cache-Control', 'private, no-cache'); res.vary('Cookie')
      return res.type('image/jpeg').sendFile(path.join(assetThumbs, asset.id), { dotfiles: 'allow' })
    }
    if (asset.kind === 'image' && (!asset.thumbAt || !existsSync(path.join(assetThumbs, asset.id)))) {
      await imageVariants.ensure(asset)
      req.user = auth.lookup(req)
      if (!req.user) fail(401, '登录已失效')
      asset = requireAsset(repo, req.user, asset.id)
    }
    if (!asset.thumbAt || !existsSync(path.join(assetThumbs, asset.id))) return res.sendStatus(404)
    res.setHeader('Cache-Control', 'private, no-cache'); res.vary('Cookie')
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'")
    res.type('image/jpeg').sendFile(path.join(assetThumbs, asset.id), { dotfiles: 'allow' })
  })
  app.post('/api/files/:id/preview', thumbUpload.single('file'), async (req, res) => {
    if (!req.file) fail(400, '请选择预览图片')
    let uploadedKey, retiredKey, committed = false
    try {
      req.user = auth.lookup(req)
      if (!req.user) fail(401, '登录已失效')
      const asset = requireAsset(repo, req.user, id(req.params.id))
      if (asset.kind !== 'image') fail(400, '仅图片支持中尺寸预览')
      if (req.user.id !== asset.uploader && req.user.account_role !== 'admin') fail(403, '仅上传者或管理员可以设置预览图')
      const bytes = readFileSync(req.file.path)
      const webp = bytes.length >= 16 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP'
      const jpeg = bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff && bytes.at(-2) === 0xff && bytes.at(-1) === 0xd9
      if (!webp && !jpeg) fail(400, '中尺寸预览须为 2 MB 以内的 WebP 或 JPEG')
      const next = { ...asset, previewAt: Math.max(Date.now(), (asset.previewAt || 0) + 1), previewType: webp ? 'image/webp' : 'image/jpeg' }
      if (storage && asset.storage?.provider === 'cos') {
        const key = `assets/${asset.id}/preview-${randomUUID()}.${webp ? 'webp' : 'jpg'}`
        uploadedKey = key
        await storage.putFile(key, req.file.path, next.previewType)
        req.user = auth.lookup(req); if (!req.user) fail(401, '登录已失效')
        const current = requireAsset(repo, req.user, asset.id)
        Object.assign(next, current, { previewAt: next.previewAt, previewType: next.previewType, storage: { ...current.storage, previewKey: key } })
        retiredKey = current.storage.previewKey
      } else renameSync(req.file.path, path.join(assetThumbs, asset.id + '.preview'))
      repo.tx(() => { repo.put('assets', next); if (retiredKey) lifecycle.retire([retiredKey]); repo.touch() })
      committed = true
      broadcast(); res.json({ asset: next, state: repo.state(req.user.id) })
    } finally {
      rmSync(req.file.path, { force: true })
      if (uploadedKey && !committed) { lifecycle.retire([uploadedKey]); lifecycle.flush() }
    }
  })
  app.get('/api/files/:id/preview', async (req, res) => {
    let asset = requireAsset(repo, req.user, id(req.params.id))
    if (await redirectCloud(req, res, asset, 'preview')) return
    if (asset.kind === 'image' && (!asset.previewAt || !existsSync(path.join(assetThumbs, asset.id + '.preview')))) {
      await imageVariants.ensure(asset)
      req.user = auth.lookup(req)
      if (!req.user) fail(401, '登录已失效')
      asset = requireAsset(repo, req.user, asset.id)
    }
    if (!asset.previewAt || !existsSync(path.join(assetThumbs, asset.id + '.preview'))) return res.sendStatus(404)
    res.setHeader('Cache-Control', 'private, no-cache'); res.vary('Cookie')
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'")
    res.type(asset.previewType || 'image/webp').sendFile(path.join(assetThumbs, asset.id + '.preview'), { dotfiles: 'allow' })
  })
  app.post('/api/canvases/:id/thumbnail', thumbUpload.single('file'), async (req, res) => {
    if (!req.file) fail(400, '请选择缩略图')
    let uploadedKey, retiredKey, committed = false
    try {
      req.user = auth.lookup(req)
      if (!req.user) fail(401, '登录已失效')
      const key = id(req.params.id)
      const c = requireCanvas(repo, req.user, key, true)
      if (req.file.mimetype !== 'image/jpeg') fail(400, '缩略图必须为 JPEG')
      let next = { ...c, thumbAt: Date.now() }
      if (storage) {
        const objectKey = `canvases/${key}/thumbnail-${randomUUID()}.jpg`
        uploadedKey = objectKey
        await storage.putFile(objectKey, req.file.path, 'image/jpeg')
        req.user = auth.lookup(req); if (!req.user) fail(401, '登录已失效')
        const current = requireCanvas(repo, req.user, key, true)
        next = { ...current, thumbAt: Date.now(), thumbnailStorage: { provider: 'cos', bucket: storage.bucket, region: storage.region, key: objectKey } }
        retiredKey = current.thumbnailStorage?.key
      } else renameSync(req.file.path, path.join(thumbs, key))
      repo.tx(() => { repo.put('canvases', next); if (retiredKey) lifecycle.retire([retiredKey]); repo.touch() })
      committed = true
      broadcast()
      res.json({ ok: true })
    } finally {
      rmSync(req.file.path, { force: true })
      if (uploadedKey && !committed) { lifecycle.retire([uploadedKey]); lifecycle.flush() }
    }
  })
  app.get('/api/canvases/:id/thumbnail', async (req, res) => {
    const key = id(req.params.id)
    const canvas = requireCanvas(repo, req.user, key)
    if (canvas.thumbnailStorage && storage) {
      const url = await cloudAssetUrl(storage, { storage: canvas.thumbnailStorage, type: 'image/jpeg', name: canvas.title + '.jpg' }, { method: req.method })
      res.setHeader('Cache-Control', 'private, no-store'); return res.redirect(302, url)
    }
    if (!existsSync(path.join(thumbs, key))) return res.sendStatus(404)
    res.type('image/jpeg').sendFile(path.join(thumbs, key), { dotfiles: 'allow' })
  })
  app.use('/api', (req, res) => res.status(404).json({ error: '接口不存在' }))
  // Vite's content-hashed public bundles are safe to reuse across reloads/releases.
  app.use('/assets', express.static(path.join(root, 'dist', 'assets'), { maxAge: '1y', immutable: true, index: false }))
  app.use(express.static(path.join(root, 'dist'), { index: 'index.html' }))
  app.use((error, req, res, next) => {
    if (req.aborted) return
    if (res.headersSent) return next(error)
    const status = error instanceof multer.MulterError ? 413 : error.status || 500
    if (status >= 500) console.error(error)
    res.status(status).json({ error: error instanceof multer.MulterError ? error.code === 'LIMIT_FILE_SIZE' ? `单个文件不能超过 ${Math.round(maxUploadBytes / 1024 / 1024)} MB，请压缩后再上传` : '上传格式不正确，请重新选择文件' : status >= 500 ? '服务暂时无法处理请求，请重试' : error.message, code: error.code || ({400:'INVALID_REQUEST',401:'AUTH_REQUIRED',403:'SCOPE_DENIED',404:'NOT_FOUND',409:'CONFLICT',413:'UPLOAD_TOO_LARGE',429:'RATE_LIMITED'}[status] || 'INTERNAL_ERROR'), requestId: req.requestId, retryable: status >= 500 || status === 429 })
  })
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 })
  server.on('upgrade', (req, socket, head) => {
    try {
      if (!sameOrigin(req)) fail(403, 'Forbidden')
      const url = new URL(req.url, 'http://localhost')
      const match = /^\/sync\/([a-zA-Z0-9_-]{1,80})$/.exec(url.pathname)
      const user = auth.lookup(req)
      if (!user) fail(401, 'Unauthorized')
      if (!match) fail(404, 'Not found')
      const c = repo.get('canvases', match[1])
      if (!c || c.trashed || !canCanvas(user, c)) fail(404, 'Not found')
      const sessionId = text(url.searchParams.get('sessionId'), 'sessionId', 200)
      wss.handleUpgrade(req, socket, head, ws => {
        ws.userId = user.id; ws.sessionToken = user.token; ws.req = req
        sockets.add(ws)
        ws.on('error', error => console.warn('WebSocket:', error.message))
        ws.on('close', () => sockets.delete(ws))
        rooms.get(c.id).handleSocketConnect({ sessionId, socket: ws, isReadonly: !canCanvas(user, c, true) })
      })
    } catch (error) {
      socket.write(`HTTP/1.1 ${error.status || 500} Rejected\r\nConnection: close\r\n\r\n`)
      socket.destroy()
    }
  })
  const heartbeat = setInterval(() => {
    lifecycle.flush()
    for (const entry of streams) {
      if (!auth.lookup(entry.req)) entry.res.end()
      else entry.res.write(': heartbeat\n\n')
    }
    for (const socket of sockets) if (!auth.lookup(socket.req)) socket.close(1008, 'Session expired')
    for (const [key, value] of limiter) if (value.until < Date.now()) limiter.delete(key)
  }, 25000).unref()
  const close = async () => {
    clearInterval(heartbeat)
    for (const entry of streams) entry.res.end()
    for (const socket of sockets) socket.terminate()
    rooms.closeAll()
    wss.close()
    await new Promise(resolve => { server.close(resolve); server.closeIdleConnections() })
    await imageVariants.drain()
    await directUploads.drain()
    await lifecycle.drain()
    repo.db.close()
  }
  return { app, server, repo, rooms, close, dataDir, storage, directUploads, lifecycle }
}
