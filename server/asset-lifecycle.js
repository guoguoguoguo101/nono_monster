import { rmSync } from 'node:fs'
import path from 'node:path'
import { fail, id, strings } from './validation.js'
import { requireAsset, canCanvas } from './permissions.js'
import { assetProjectIds } from '../shared/asset-projects.js'
import { randomUUID } from 'node:crypto'

export function createAssetLifecycle({ repo, rooms, uploads, assetThumbs, storage }) {
  const cleanup = new Map()
  const retire = keys => {
    if (keys.length) repo.put('cloud_cleanup', { id: 'gc_' + randomUUID(), cloudKeys: keys, pending: true, deletedAt: Date.now() })
  }
  const owned = (user, input) => {
    const ids = [...new Set(strings(input, 100).map(id))]
    if (!ids.length) fail(400, '请选择素材')
    return ids.map(key => {
      const asset = requireAsset(repo, user, key, true)
      if (user.id !== asset.uploader && user.account_role !== 'admin') fail(403, '仅上传者或管理员可以操作此素材')
      return asset
    })
  }
  const references = (user, input) => {
    const ids = [...new Set(strings(input, 100).map(id))]
    const assets = ids.map(key => requireAsset(repo, user, key, true)), placed = rooms.assetLinks(ids)
    const canvases = new Map()
    for (const { canvas, shapeIds } of placed) if (canCanvas(user, canvas)) canvases.set(canvas.id, { id: canvas.id, title: canvas.title, shapeIds, trashed: !!canvas.trashed, placed: true })
    for (const asset of assets) for (const key of assetProjectIds(asset)) {
      const canvas = repo.get('canvases', key)
      if (canvas && canCanvas(user, canvas) && !canvases.has(key)) canvases.set(key, { id: key, title: canvas.title, shapeIds: [], trashed: !!canvas.trashed, placed: false })
    }
    const messageCount = repo.list('messages').filter(m => m.attach?.some(key => ids.includes(key))).length
    return { assetCount: assets.length, canvasCount: placed.length, messageCount, hasReferences: !!(placed.length || messageCount), canvases: [...canvases.values()] }
  }
  const trash = (user, ids) => {
    const assets = owned(user, ids)
    for (const asset of assets) if (!asset.trashed) repo.put('assets', { ...asset, trashed: Date.now() })
    return { trashed: assets.map(a => a.id) }
  }
  const restore = (user, ids) => {
    const assets = owned(user, ids)
    for (const asset of assets) { const next = { ...asset }; delete next.trashed; repo.put('assets', next) }
    return { restored: assets.map(a => a.id) }
  }
  const purge = (user, ids) => {
    const assets = owned(user, ids)
    if (assets.some(a => !a.trashed)) fail(409, '永久删除前请先移到回收站')
    for (const asset of assets) {
      const cloudKeys = asset.storage?.provider === 'cos' ? [asset.storage.key, asset.storage.thumbnailKey, asset.storage.previewKey].filter(Boolean) : []
      repo.put('asset_tombstones', { id: asset.id, pending: true, deletedAt: Date.now(), ...(cloudKeys.length ? { cloudKeys } : {}) }); repo.del('assets', asset.id)
    }
    return { purgeAssets: assets.map(a => a.id) }
  }
  const flush = () => {
    const pending = repo.list('asset_tombstones').filter(a => a.pending)
    const retired = repo.list('cloud_cleanup').filter(a => a.pending)
    if (!pending.length && !retired.length) return
    if (pending.length) rooms.purgeAssets(pending.map(a => a.id))
    for (const job of [...pending, ...retired]) {
      if (cleanup.has(job.id)) continue
      const collection = job.id.startsWith('gc_') ? 'cloud_cleanup' : 'asset_tombstones'
      for (const file of [path.join(uploads, job.id), path.join(assetThumbs, job.id), path.join(assetThumbs, job.id + '.preview')]) rmSync(file, { force: true })
      if (job.cloudKeys?.length) {
        if (!storage) continue
        const task = storage.remove(job.cloudKeys).then(() => repo.put(collection, { ...job, pending: false }))
          .catch(() => console.warn('Cloud asset cleanup will be retried:', job.id)).finally(() => cleanup.delete(job.id))
        cleanup.set(job.id, task)
      } else repo.put(collection, { ...job, pending: false })
    }
  }
  return { references, trash, restore, purge, retire, flush, drain: () => Promise.allSettled([...cleanup.values()]) }
}
