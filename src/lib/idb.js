// Legacy browser-file helpers, retained for a future explicit migration. The running app uses server files.js.
let dbp
function db() {
  dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open('lotus-files', 1)
    r.onupgradeneeded = () => r.result.createObjectStore('files')
    r.onsuccess = () => res(r.result)
    r.onerror = () => rej(r.error)
  })
  return dbp
}
const run = async (mode, fn) => {
  const d = await db()
  return new Promise((res, rej) => {
    const tx = d.transaction('files', mode)
    const req = fn(tx.objectStore('files'))
    tx.oncomplete = () => res(req?.result)
    tx.onerror = () => rej(tx.error)
  })
}
export const idbPut = (k, v) => run('readwrite', (s) => s.put(v, k))
export const idbGet = (k) => run('readonly', (s) => s.get(k))
export const idbDel = (k) => run('readwrite', (s) => s.delete(k))
