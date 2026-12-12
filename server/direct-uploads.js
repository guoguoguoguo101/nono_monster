import { randomUUID } from 'node:crypto'
import { fail, id, text, number } from './validation.js'
import { requireCanvas, requireAsset } from './permissions.js'

const inlineTypes = new Set(['image/png','image/jpeg','image/gif','image/webp','image/avif','image/bmp','application/pdf','video/mp4','video/webm','video/ogg','model/gltf-binary'])
export const fileKind = (name, type) => type.startsWith('image/') ? 'image' : type === 'application/pdf' ? 'pdf' : /\.glb$/i.test(name) ? 'model' : type.startsWith('video/') ? 'video' : /\.(docx?|xlsx?|pptx?|txt|md|csv)$/i.test(name) ? 'doc' : 'other'
export const safeFileType = (name, supplied) => /\.pdf$/i.test(name) ? 'application/pdf' : /\.glb$/i.test(name) ? 'model/gltf-binary' : inlineTypes.has(supplied) ? supplied : 'application/octet-stream'

export function createDirectUploads({ repo, storage, maxBytes, notify }) {
  const running = new Map()
  const save = job => repo.db.prepare('INSERT INTO upload_intents VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET json=excluded.json, expires_at=excluded.expires_at').run(job.id, job.userId, JSON.stringify(job), job.expiresAt)
  const find = (user, key, client) => {
    const row = repo.db.prepare('SELECT json FROM upload_intents WHERE id=? AND user_id=?').get(id(key), user.id)
    if (!row) fail(404, '上传任务不存在')
    const job = JSON.parse(row.json)
    if (job.client !== client) fail(403, '上传任务不属于当前凭据')
    return job
  }
  const usedBytes = user => repo.list('assets').filter(a => a.uploader === user.id).reduce((n, a) => n + a.size, 0)
  const quota = () => Number(process.env.MAX_USER_STORAGE_MB || 1024) * 1024 * 1024
  const prepare = (user, input, { client = 'browser', authorize = () => {}, visibility = 'team' } = {}) => {
    if (!storage) fail(409, '云存储尚未启用', 'STORAGE_DISABLED')
    const name = text(input.name, '文件名', 255)
    if (/\.gltf$/i.test(name)) fail(400, '3D 模型请上传单文件 .glb 格式')
    const size = number(input.size, '文件大小', 0, Number.MAX_SAFE_INTEGER)
    if (!Number.isSafeInteger(size)) fail(400, '文件大小格式不正确')
    if (size > maxBytes) fail(413, `单个文件不能超过 ${Math.round(maxBytes / 1024 / 1024)} MB`, 'UPLOAD_TOO_LARGE')
    const canvasId = input.canvasId ? id(input.canvasId) : null
    const source = input.source || 'library'
    if (!['library','canvas','chat'].includes(source)) fail(400, '无效的来源')
    authorize(canvasId)
    if (canvasId) requireCanvas(repo, user, canvasId, true)
    const pending = repo.db.prepare('SELECT json FROM upload_intents WHERE user_id=? AND expires_at>?').all(user.id, Date.now()).map(r => JSON.parse(r.json)).filter(j => j.status === 'pending')
    if (pending.length >= 32) fail(429, '等待中的上传任务过多，请取消部分任务或稍后重试')
    if (usedBytes(user) + pending.reduce((n, j) => n + j.size, 0) + size > quota()) fail(413, '账号素材空间已达上限', 'QUOTA_EXCEEDED')
    const type = safeFileType(name, text(input.type || 'application/octet-stream', '文件类型', 100))
    const key = 'u_' + randomUUID(), assetId = 'f_' + randomUUID()
    const extension = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif', 'image/avif': '.avif', 'image/bmp': '.bmp', 'application/pdf': '.pdf', 'model/gltf-binary': '.glb' }[type] || '.bin'
    const job = { id: key, assetId, userId: user.id, client, name, size, type, kind: fileKind(name, type), source, canvasId, visibility,
      ...(typeof input.sha256 === 'string' && /^[a-f0-9]{64}$/.test(input.sha256) ? { clientSha256: input.sha256 } : {}),
      stageKey: `staging/${key}${extension}`, finalKey: `assets/${assetId}/original${extension}`, status: 'pending', expiresAt: Date.now() + 20 * 60000 }
    repo.db.prepare('DELETE FROM upload_intents WHERE expires_at<?').run(Date.now() - 86400000)
    save(job)
    return { uploadId: job.id, upload: storage.postForm(job.stageKey, size, type), maxUploadBytes: maxBytes }
  }
  const complete = async (user, key, { client = 'browser', authorize = () => {} } = {}) => {
    let job = find(user, key, client)
    authorize(job.canvasId)
    if (job.canvasId) requireCanvas(repo, user, job.canvasId, true)
    if (job.status === 'complete') return { asset: requireAsset(repo, user, job.assetId), reused: true }
    if (job.status !== 'pending' || job.expiresAt <= Date.now()) fail(410, '上传任务已过期或取消，请重新上传')
    if (running.has(job.id)) { await running.get(job.id); return complete(user, key, { client, authorize }) }
    const task = (async () => {
      let promoted = false
      try {
        const head = await storage.head(job.stageKey)
        if (Number(head.headers['content-length']) !== job.size) fail(400, '实际文件大小与上传登记不一致', 'SIZE_MISMATCH')
        await storage.copy(job.stageKey, job.finalKey, head.headers.etag || head.ETag, job.type)
        promoted = true
        const headerBytes = job.kind === 'pdf' ? 5 : job.kind === 'model' ? 12 : 0
        const prefix = headerBytes && job.size ? await storage.prefix(job.finalKey, Math.min(job.size, headerBytes)) : Buffer.alloc(0)
        const now = Date.now()
        const asset = { id: job.assetId, name: job.name, size: job.size, type: job.type, kind: job.kind, source: job.source, canvasId: job.canvasId,
          visibility: job.visibility, tags: [], uploader: user.id, createdAt: now,
          ...(job.clientSha256 ? { clientSha256: job.clientSha256 } : {}), storage: { provider: 'cos', bucket: storage.bucket, region: storage.region, key: job.finalKey } }
        if (job.kind === 'image') {
          let info
          try { info = await storage.imageInfo(job.finalKey) }
          catch { fail(415, '无法识别图片，请重新导出为 JPG、PNG 或 WebP 后上传', 'INVALID_IMAGE') }
          let w = Number(info.width), h = Number(info.height)
          if ([5,6,7,8].includes(Number(info.orientation))) [w, h] = [h, w]
          if (!w || !h || w > 100000 || h > 100000 || w * h > 100000000) fail(415, '图片尺寸超出限制', 'INVALID_IMAGE')
          const actualType = { png: 'image/png', jpeg: 'image/jpeg', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', bmp: 'image/bmp' }[info.format?.toLowerCase()]
          if (!actualType) fail(415, '暂不支持此图片格式，请转为 JPG、PNG 或 WebP', 'INVALID_IMAGE')
          Object.assign(asset, { type: actualType, w, h, thumbAt: now, previewAt: now, previewType: 'image/webp' })
        }
        if (job.kind === 'pdf' && prefix.toString('ascii', 0, 5) !== '%PDF-') fail(400, 'PDF 文件头无效', 'INVALID_FILE')
        if (job.kind === 'model' && (prefix.toString('ascii', 0, 4) !== 'glTF' || prefix.length < 12 || prefix.readUInt32LE(4) !== 2 || prefix.readUInt32LE(8) !== job.size)) fail(400, 'GLB 模型文件头无效', 'INVALID_FILE')
        authorize(job.canvasId)
        if (job.canvasId) requireCanvas(repo, user, job.canvasId, true)
        repo.tx(() => {
          // Re-read after network I/O: a logout, cancellation, deletion or quota change may have occurred.
          job = find(user, key, client)
          if (job.status !== 'pending' || job.expiresAt <= Date.now()) fail(410, '上传任务已取消或过期')
          if (usedBytes(user) + job.size > quota()) fail(413, '账号素材空间已达上限', 'QUOTA_EXCEEDED')
          repo.put('assets', asset); save({ ...job, status: 'complete', expiresAt: Date.now() + 86400000 }); repo.touch()
        })
        notify()
        storage.remove([job.stageKey]).catch(() => {}) // Lifecycle is the fallback for interrupted cleanup.
        return { asset, reused: false }
      } catch (error) {
        if (promoted) await storage.remove([job.finalKey]).catch(() => {})
        if (error.statusCode && !error.status) fail(502, '云存储暂时不可用，请重试', 'STORAGE_ERROR')
        throw error
      }
    })()
    running.set(job.id, task)
    try { return await task } finally { running.delete(job.id) }
  }
  const cancel = async (user, key, { client = 'browser', authorize = () => {} } = {}) => {
    const job = find(user, key, client); authorize(job.canvasId)
    if (job.status === 'complete') fail(409, '文件已保存，请从素材库操作')
    save({ ...job, status: 'cancelled' })
    await storage.remove([job.stageKey]).catch(() => {})
    return { ok: true }
  }
  return { prepare, complete, cancel, drain: () => Promise.allSettled([...running.values()]) }
}
