// Bounded, account-scoped memory cache. HTTP cache always revalidates on the server.
const MAX_BYTES = 64 * 1024 * 1024, MAX_ENTRIES = 4
const entries = new Map()
let scope = null, generation = 0
export function clearModelCache() { entries.clear(); generation++ }
export function setModelCacheScope(userId) {
  if (scope !== userId) { clearModelCache(); scope = userId }
}
export function rememberModelFile(userId, id, blob) {
  if (!userId || scope !== userId || blob.size > MAX_BYTES) return
  entries.delete(id); entries.set(id, blob)
  while (entries.size > MAX_ENTRIES || [...entries.values()].reduce((n, b) => n + b.size, 0) > MAX_BYTES) entries.delete(entries.keys().next().value)
}
export async function loadModelFile(id, { signal, onProgress = () => {} } = {}) {
  const current = generation, userId = scope, url = '/api/files/' + encodeURIComponent(id)
  const cached = entries.get(id)
  const response = await fetch(url, { method: cached ? 'HEAD' : 'GET', credentials: 'same-origin', cache: cached ? 'no-store' : 'default', signal })
  if (!response.ok) {
    entries.delete(id)
    if (response.status === 401) window.dispatchEvent(new Event('lotus:session-expired'))
    throw new Error(response.status === 404 ? '模型已删除或你没有查看权限' : '模型加载失败，请重试')
  }
  signal?.throwIfAborted()
  if (current !== generation) throw new DOMException('Account changed', 'AbortError')
  if (cached) {
    entries.delete(id); entries.set(id, cached)
    onProgress({ loaded: cached.size, total: cached.size, cached: true })
    return cached
  }
  const total = Number(response.headers.get('Content-Length')) || 0
  const reader = response.body.getReader(), chunks = []
  let loaded = 0, updatedAt = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (current !== generation) throw new DOMException('Account changed', 'AbortError')
      chunks.push(value); loaded += value.byteLength
      if (performance.now() - updatedAt > 100) { onProgress({ loaded, total, cached: false }); updatedAt = performance.now() }
    }
  } catch (error) { await reader.cancel().catch(() => {}); throw error }
  finally { reader.releaseLock() }
  signal?.throwIfAborted()
  if (total && loaded !== total) throw new Error('模型下载不完整，请重试')
  const blob = new Blob(chunks, { type: 'model/gltf-binary' })
  if (current === generation) rememberModelFile(userId, id, blob)
  onProgress({ loaded, total: total || loaded, cached: false })
  return blob
}
