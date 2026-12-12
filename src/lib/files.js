import { useEffect, useState, useSyncExternalStore } from 'react'
import { request, notifyError, uploadForm } from './api.js'
import { acceptState, getState } from './store.js'
import { rememberModelFile } from './model-cache.js'
import { createModelPoster } from './model-renderer.js'
import { enqueueUpload } from './upload-queue.js'

export const fileUrl = id => '/api/files/' + encodeURIComponent(id)
export const assetThumbnailUrl = a => a && (a.thumbAt || a.kind === 'image') ? fileUrl(a.id) + '/thumbnail?v=' + (a.thumbAt || a.createdAt || 0) : null
export const assetPreviewUrl = a => a && (a.previewAt || a.kind === 'image') ? fileUrl(a.id) + '/preview?v=' + (a.previewAt || a.createdAt || 0) : null
const thumbnailTasks = new Map(), taskListeners = new Set()
const setThumbnailStatus = (id, status) => { thumbnailTasks.set(id, status); taskListeners.forEach(l => l()) }
export function useThumbnailStatus(id) {
  return useSyncExternalStore(l => (taskListeners.add(l), () => taskListeners.delete(l)), () => thumbnailTasks.get(id))
}
export async function uploadAssetThumbnail(id, blob) {
  const form = new FormData(); form.append('file', blob, 'preview.jpg')
  const data = await request(fileUrl(id) + '/thumbnail', { method: 'POST', body: form })
  acceptState(data.state); return data.asset
}
export async function uploadImageVariants(id, variants, userId = getState().meId) {
  if (getState().meId !== userId || getState().auth !== 'ready') return null
  let asset
  if (variants.thumbnail) asset = await uploadAssetThumbnail(id, variants.thumbnail)
  if (variants.preview && getState().meId === userId && getState().auth === 'ready') {
    const form = new FormData(); form.append('file', variants.preview, 'preview.webp')
    const data = await request(fileUrl(id) + '/preview', { method: 'POST', body: form })
    acceptState(data.state); asset = data.asset
  }
  return asset
}
export const getBlobUrl = async id => fileUrl(id)
export function useBlobUrl(id) {
  const [url, setUrl] = useState(null)
  useEffect(() => setUrl(id ? fileUrl(id) : null), [id])
  return url
}
export function downloadFile(id) {
  const a = document.createElement('a')
  a.href = fileUrl(id) + '?download=1'; a.click()
}
function sizeError(file) {
  const limit = getState().maxUploadBytes || 100 * 1024 * 1024
  return file.size > limit ? new Error(`“${file.name || '文件'}”超过 ${Math.round(limit / 1024 / 1024)} MB 上限，未上传，请压缩后再试`) : null
}
export async function saveFile(file, { source = 'library', canvasId = null } = {}) {
  const invalid = sizeError(file)
  if (invalid) throw invalid
  const userId = getState().meId
  const authorized = () => {
    if (getState().meId !== userId || getState().auth !== 'ready') throw new DOMException('登录状态已变化', 'AbortError')
  }
  return enqueueUpload({ name: file.name || '粘贴的图片.png', total: file.size, source, project: getState().canvases.find(c => c.id === canvasId)?.title, run: async ({ signal, report }) => {
    authorized(); signal.throwIfAborted()
    // Validate on the receiving service/COS; FileReader prechecks can hang on browser-managed files.
    const progress = { signal,
      onProgress: (loaded, total) => report({ loaded: Math.min(file.size, Math.round(loaded / total * file.size)) }),
      onSent: () => report({ phase: 'saving', loaded: file.size, speed: 0 }),
    }
    let data, uploadId
    try {
      if (getState().storageMode === 'cos') {
        const ticket = await request('/api/uploads', { method: 'POST', body: { name: file.name || '粘贴的图片.png', size: file.size, type: file.type || 'application/octet-stream', source, canvasId }, signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]) })
        uploadId = ticket.uploadId
        authorized(); signal.throwIfAborted()
        const form = new FormData()
        for (const [key, value] of Object.entries(ticket.upload.fields)) form.append(key, value)
        form.append('file', file, file.name || 'file')
        report({ phase: 'uploading' })
        await uploadForm(ticket.upload.url, form, progress)
        data = await request('/api/uploads/' + encodeURIComponent(uploadId) + '/complete', { method: 'POST', body: {}, signal: AbortSignal.any([signal, AbortSignal.timeout(120000)]) })
      } else {
        const form = new FormData()
        form.append('file', file); form.append('name', file.name || '粘贴的图片.png')
        form.append('type', file.type || 'application/octet-stream'); form.append('source', source)
        if (canvasId) form.append('canvasId', canvasId)
        report({ phase: 'uploading' })
        data = await uploadForm('/api/files', form, progress)
      }
    } catch (error) {
      if (uploadId) request('/api/uploads/' + encodeURIComponent(uploadId), { method: 'DELETE' }).catch(() => {})
      throw error
    }
    authorized(); signal.throwIfAborted(); acceptState(data.state)
    let savedAsset = data.asset
    // COS serves image derivatives itself; saving the original never waits for browser image decoding.
    if (savedAsset.kind === 'image' && savedAsset.storage?.provider === 'cos') return savedAsset
    if (['image', 'model'].includes(savedAsset.kind)) {
      report({ phase: 'processing', speed: 0 }); setThumbnailStatus(savedAsset.id, 'pending')
      try {
        if (savedAsset.kind === 'model') rememberModelFile(userId, savedAsset.id, file)
        if (savedAsset.kind === 'model') {
          const result = await createModelPoster(file)
          authorized()
          savedAsset = await uploadAssetThumbnail(savedAsset.id, result)
        } else {
          // Generate on server disk without decoding local files or uploading
          // derivatives in the browser. HEAD transfers no image body.
          const previewSignal = AbortSignal.any([signal, AbortSignal.timeout(30000)])
          for (const variant of ['thumbnail', 'preview']) {
            const response = await fetch(fileUrl(savedAsset.id) + '/' + variant, { method: 'HEAD', credentials: 'same-origin', signal: previewSignal })
            if (!response.ok) throw new Error('预览图暂未生成')
          }
          authorized()
          const state = await request('/api/state', { signal: previewSignal })
          acceptState(state); savedAsset = state.assets.find(asset => asset.id === savedAsset.id) || savedAsset
        }
        thumbnailTasks.delete(savedAsset.id)
      } catch {
        setThumbnailStatus(savedAsset.id, 'failed')
        report({ note: '文件已上传，预览图暂未生成，可打开预览后重试' })
      } finally { taskListeners.forEach(listener => listener()) }
    }
    return savedAsset
  } })
}
// A small server should not receive several large uploads at once.
export async function saveFiles(files, opts) {
  const valid = []
  for (const file of files) { const invalid = sizeError(file); if (invalid) notifyError(invalid); else valid.push(file) }
  const results = await Promise.allSettled(valid.map(file => saveFile(file, opts)))
  return results.filter(result => result.status === 'fulfilled').map(result => result.value)
}
export async function uploadThumbnail(id, blob) {
  const form = new FormData(); form.append('file', blob, 'thumbnail.jpg')
  return request('/api/canvases/' + encodeURIComponent(id) + '/thumbnail', { method: 'POST', body: form })
}
export async function withUploadError(fn) {
  try { return await fn() } catch (error) { notifyError(error); return null }
}
