import { useSyncExternalStore } from 'react'

let tasks = [], active = false
const operations = new Map(), listeners = new Set()
const terminal = task => ['complete', 'cancelled'].includes(task.phase)
const emit = () => listeners.forEach(listener => listener())
const update = (id, patch) => { tasks = tasks.map(task => task.id === id ? { ...task, ...patch } : task); emit() }
export const getUploads = () => tasks
export function useUploads() { return useSyncExternalStore(listener => { listeners.add(listener); return () => listeners.delete(listener) }, getUploads) }

async function drain() {
  if (active) return
  const task = tasks.find(task => task.phase === 'queued')
  if (!task) return
  active = true
  const operation = operations.get(task.id), controller = new AbortController()
  operation.controller = controller
  update(task.id, { phase: 'preparing', error: '', loaded: 0, speed: 0 })
  let previousTime = performance.now(), previousLoaded = 0, speed = 0
  const report = patch => {
    if (controller.signal.aborted) return
    if (patch.loaded !== undefined) {
      const now = performance.now(), elapsed = now - previousTime
      if (elapsed >= 200) {
        const sample = Math.max(0, patch.loaded - previousLoaded) * 1000 / elapsed
        speed = speed ? speed * .6 + sample * .4 : sample
        previousTime = now; previousLoaded = patch.loaded
      }
      patch = { ...patch, speed }
    }
    update(task.id, patch)
  }
  try {
    const asset = await new Promise((resolve, reject) => {
      const abort = () => reject(new DOMException('已取消上传', 'AbortError'))
      controller.signal.addEventListener('abort', abort, { once: true })
      Promise.resolve().then(() => {
        controller.signal.throwIfAborted()
        return operation.run({ signal: controller.signal, report })
      }).then(resolve, reject).finally(() => controller.signal.removeEventListener('abort', abort))
    })
    if (!controller.signal.aborted) {
      update(task.id, { phase: 'complete', loaded: task.total, speed: 0 })
      operation.resolve(asset); operations.delete(task.id)
    }
  } catch (error) {
    if (controller.signal.aborted || error.name === 'AbortError') cancelUpload(task.id)
    else update(task.id, { phase: 'error', error: error.message || '上传失败，请重试', speed: 0 })
    // Keep the caller waiting for retry/cancel, so a canvas retry still inserts
    // into its original drop position instead of creating an orphan library file.
  } finally { active = false; drain() }
}
export function enqueueUpload({ name, total, source, project, run }) {
  const id = crypto.randomUUID()
  const promise = new Promise((resolve, reject) => operations.set(id, { run, resolve, reject }))
  tasks = [...tasks.filter((task, index) => !terminal(task) || index >= tasks.length - 15), { id, name, total, source, project, phase: 'queued', loaded: 0, speed: 0 }]
  emit(); drain()
  return promise
}
export function retryUpload(id) {
  if (!operations.has(id) || tasks.find(task => task.id === id)?.phase !== 'error') return
  update(id, { phase: 'queued', error: '', loaded: 0, speed: 0 }); drain()
}
export function cancelUpload(id) {
  const operation = operations.get(id)
  if (!operation) return
  operation.controller?.abort()
  update(id, { phase: 'cancelled', speed: 0 })
  operation.reject(new DOMException('已取消上传', 'AbortError')); operations.delete(id)
  drain()
}
export function clearFinishedUploads() { tasks = tasks.filter(task => !terminal(task)); emit() }
export function resetUploads() {
  for (const id of [...operations.keys()]) cancelUpload(id)
  tasks = []; emit()
}
