import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { open, rename, rm } from 'node:fs/promises'
import path from 'node:path'
import { fail, text } from './validation.js'
import { originalObjectKey } from './object-storage.js'

export async function hashFile(file) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}
function imageInfo(b) {
  if (b.length >= 24 && b.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return { type: 'image/png', w: b.readUInt32BE(16), h: b.readUInt32BE(20) }
  if (b.length >= 10 && /^GIF8[79]a/.test(b.toString('ascii', 0, 6))) return { type: 'image/gif', w: b.readUInt16LE(6), h: b.readUInt16LE(8) }
  if (b.length >= 30 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') {
    const tag = b.toString('ascii', 12, 16)
    if (tag === 'VP8X') return { type: 'image/webp', w: b.readUIntLE(24, 3) + 1, h: b.readUIntLE(27, 3) + 1 }
    if (tag === 'VP8 ' && b[23] === 0x9d && b[24] === 1 && b[25] === 0x2a) return { type: 'image/webp', w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff }
    if (tag === 'VP8L' && b[20] === 0x2f) { const bits = b.readUInt32LE(21); return { type: 'image/webp', w: (bits & 0x3fff) + 1, h: ((bits >>> 14) & 0x3fff) + 1 } }
  }
  if (b[0] === 255 && b[1] === 216) {
    let p = 2
    while (p + 8 < b.length) {
      if (b[p++] !== 255) break
      while (b[p] === 255) p++
      const marker = b[p++]
      if (marker === 0xd9 || marker === 0xda) break
      const len = b.readUInt16BE(p)
      if (len < 2) break
      if ([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)) return { type: 'image/jpeg', h: b.readUInt16BE(p + 3), w: b.readUInt16BE(p + 5) }
      p += len
    }
  }
  return null
}
export async function storeAgentAsset({ repo, uploads, storage, file, user, canvasId, suppliedHash, suppliedName, authorize = () => {} }) {
  if (!file) fail(400, '请选择文件')
  let destination
  let cloudKey
  try {
    const original = file.originalname
    const utf8 = Buffer.from(original, 'latin1').toString('utf8')
    const decoded = !utf8.includes('\uFFFD') && Buffer.from(utf8, 'utf8').toString('latin1') === original ? utf8 : original
    const name = text(suppliedName || decoded, '文件名', 255)
    const sha256 = await hashFile(file.path)
    authorize()
    if (suppliedHash && suppliedHash !== sha256) fail(400, '文件校验和不匹配', 'HASH_MISMATCH')
    // Dedupe is per owner and target canvas, never reveals another user's files.
    const existing = repo.list('assets').find(a => a.uploader === user.id && (a.canvasId || null) === canvasId && a.sha256 === sha256)
    if (existing?.trashed) fail(409, '相同素材已在回收站，请先恢复或永久删除', 'ASSET_TRASHED')
    if (existing) return { asset: existing, reused: true }
    const quota = Number(process.env.MAX_USER_STORAGE_MB || 1024) * 1024 * 1024
    if (repo.list('assets').filter(a => a.uploader === user.id).reduce((sum, a) => sum + a.size, 0) + file.size > quota) fail(413, '账号素材空间已达上限', 'QUOTA_EXCEEDED')
    const handle = await open(file.path, 'r')
    const b = Buffer.alloc(Math.min(file.size, 262144))
    try { await handle.read(b, 0, b.length, 0) } finally { await handle.close() }
    const image = imageInfo(b)
    if ((/^image\//i.test(file.mimetype) || /\.(png|jpe?g|gif|webp)$/i.test(name)) && !image) fail(400, '图片格式无效；支持 PNG、JPEG、GIF、WebP', 'INVALID_FILE')
    if (image && (!image.w || !image.h || image.w > 100000 || image.h > 100000 || image.w * image.h > 100000000)) fail(400, '图片尺寸超出限制', 'INVALID_FILE')
    const pdf = b.toString('ascii', 0, 5) === '%PDF-'
    if (/\.pdf$/i.test(name) && !pdf) fail(400, 'PDF 文件头无效', 'INVALID_FILE')
    const asset = { id: 'f_' + randomUUID(), name, type: image?.type || (pdf ? 'application/pdf' : 'application/octet-stream'), kind: image ? 'image' : pdf ? 'pdf' : 'doc', size: file.size, source: 'canvas', canvasId, visibility: 'private', tags: [], uploader: user.id, createdAt: Date.now(), sha256, ...(image || {}) }
    destination = path.join(uploads, asset.id)
    await rename(file.path, destination)
    if (storage) {
      cloudKey = originalObjectKey(asset)
      await storage.putFile(cloudKey, destination, asset.type)
      asset.storage = { provider: 'cos', bucket: storage.bucket, region: storage.region, key: cloudKey }
      if (asset.kind === 'image') Object.assign(asset, { thumbAt: asset.createdAt, previewAt: asset.createdAt, previewType: 'image/webp' })
    }
    authorize()
    try { repo.tx(() => {
      const used = repo.list('assets').filter(a => a.uploader === user.id).reduce((sum, a) => sum + a.size, 0)
      if (used + file.size > quota) fail(413, '账号素材空间已达上限', 'QUOTA_EXCEEDED')
      repo.put('assets', asset); repo.touch()
    }) }
    catch (error) {
      const duplicate = repo.list('assets').find(a => a.uploader === user.id && (a.canvasId || null) === canvasId && a.sha256 === sha256)
      if (!duplicate) throw error
      if (duplicate.trashed) fail(409, '相同素材已在回收站，请先恢复或永久删除', 'ASSET_TRASHED')
      await rm(destination, { force: true }); destination = null
      if (cloudKey) await storage.remove([cloudKey])
      return { asset: duplicate, reused: true }
    }
    if (storage) await rm(destination, { force: true })
    return { asset, reused: false }
  } catch (error) {
    if (destination) await rm(destination, { force: true })
    if (cloudKey) await storage.remove([cloudKey]).catch(() => {})
    throw error
  } finally { await rm(file.path, { force: true }) }
}
