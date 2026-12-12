import path from 'node:path'
import { existsSync, createReadStream, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { openDatabase } from '../server/db.js'
import { createCosStorage } from '../server/object-storage.js'

const storage = createCosStorage()
if (!storage) throw new Error('COS configuration is required')
const dataDir = path.resolve(process.env.DATA_DIR || 'data'), repo = openDatabase(dataDir)
const report = { startedAt: new Date().toISOString(), bucket: storage.bucket, assets: [], canvases: [], failures: [], retainedLocalFiles: true }
const extension = type => ({ 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp', 'image/avif': '.avif', 'image/bmp': '.bmp', 'application/pdf': '.pdf', 'model/gltf-binary': '.glb' }[type] || '.bin')
async function verifiedUpload(key, filename, type) {
  const hash = createHash('md5')
  for await (const chunk of createReadStream(filename)) hash.update(chunk)
  const md5 = hash.digest('hex')
  let head
  try { head = await storage.head(key) } catch (error) { if (error.statusCode !== 404) throw error }
  if (!head || head.headers.etag?.replaceAll('"', '') !== md5) {
    await storage.putFile(key, filename, type)
    head = await storage.head(key)
  }
  if (head.headers.etag?.replaceAll('"', '') !== md5) throw new Error('COS checksum mismatch')
  return { key, bytes: Number(head.headers['content-length']), md5 }
}
try {
  for (const asset of repo.list('assets')) {
    if (asset.storage?.provider === 'cos') continue
    const objects = [], location = { provider: 'cos', bucket: storage.bucket, region: storage.region }
    try {
      const original = path.join(dataDir, 'uploads', asset.id)
      if (!existsSync(original)) throw new Error('Local original missing')
      location.key = `assets/${asset.id}/original${extension(asset.type)}`
      objects.push(await verifiedUpload(location.key, original, asset.type))
      for (const [field, suffix, type] of [['thumbnailKey','','image/jpeg'],['previewKey','.preview',asset.previewType || 'image/webp']]) {
        const filename = path.join(dataDir, 'asset-previews', asset.id + suffix)
        if (!existsSync(filename)) continue
        location[field] = `assets/${asset.id}/migrated-${field}${extension(type)}`
        objects.push(await verifiedUpload(location[field], filename, type))
      }
      repo.tx(() => {
        const current = repo.get('assets', asset.id)
        if (!current) { repo.put('cloud_cleanup', { id: 'gc_migration_' + asset.id, pending: true, cloudKeys: objects.map(o => o.key), deletedAt: Date.now() }); return }
        if (current.storage?.provider === 'cos') return
        repo.put('assets', { ...current, storage: location, ...(asset.kind === 'image' ? { thumbAt: current.thumbAt || current.createdAt, previewAt: current.previewAt || current.createdAt, previewType: current.previewType || 'image/webp' } : {}) })
        repo.touch()
      })
      report.assets.push({ id: asset.id, objects })
    } catch (error) { report.failures.push({ id: asset.id, kind: 'asset', error: error.message }) }
  }
  for (const canvas of repo.list('canvases')) {
    if (canvas.thumbnailStorage?.provider === 'cos') continue
    const filename = path.join(dataDir, 'thumbnails', canvas.id)
    if (!existsSync(filename)) continue
    try {
      const key = `canvases/${canvas.id}/migrated-thumbnail.jpg`, object = await verifiedUpload(key, filename, 'image/jpeg')
      repo.tx(() => {
        const current = repo.get('canvases', canvas.id)
        if (!current) { repo.put('cloud_cleanup', { id: 'gc_migration_' + canvas.id, pending: true, cloudKeys: [key], deletedAt: Date.now() }); return }
        if (current.thumbnailStorage) return
        // Do not replace a thumbnail that was regenerated while migration was uploading it.
        if (current.thumbAt !== canvas.thumbAt) return
        repo.put('canvases', { ...current, thumbnailStorage: { provider: 'cos', bucket: storage.bucket, region: storage.region, key } }); repo.touch()
      })
      report.canvases.push({ id: canvas.id, object })
    } catch (error) { report.failures.push({ id: canvas.id, kind: 'canvas', error: error.message }) }
  }
  report.finishedAt = new Date().toISOString()
  report.remainingLocalAssets = repo.list('assets').filter(a => a.storage?.provider !== 'cos').map(a => a.id)
  const filename = path.join(dataDir, 'cos-migration-report.json')
  writeFileSync(filename, JSON.stringify(report, null, 2), { mode: 0o600 })
  console.log(JSON.stringify({ bucket: report.bucket, migratedAssets: report.assets.length, migratedCanvases: report.canvases.length, objects: [...report.assets.flatMap(a => a.objects), ...report.canvases.map(c => c.object)].length, failures: report.failures, remainingLocalAssets: report.remainingLocalAssets, retainedLocalFiles: true, report: filename }))
  if (report.failures.length || report.remainingLocalAssets.length) process.exitCode = 1
} finally { repo.db.close() }
