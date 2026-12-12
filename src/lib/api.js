export const notifyError = error => { if (error.name !== 'AbortError') window.dispatchEvent(new CustomEvent('lotus:toast', { detail: error.message || '操作失败，请重试' })) }

// XMLHttpRequest reports real upload bytes; fetch has no browser upload progress event.
export function uploadForm(url, body, { signal, onProgress = () => {}, onSent = () => {} } = {}) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    let finished = false, idleTimer
    const abort = () => xhr.abort()
    const finish = (error, data) => { if (finished) return; finished = true; clearTimeout(idleTimer); signal?.removeEventListener('abort', abort); error ? reject(error) : resolve(data) }
    const watchIdle = (message, ms = 30000) => {
      clearTimeout(idleTimer)
      idleTimer = setTimeout(() => { finish(new Error(message)); xhr.abort() }, ms)
    }
    if (signal?.aborted) return reject(new DOMException('已取消上传', 'AbortError'))
    xhr.open('POST', url); xhr.withCredentials = new URL(url, location.href).origin === location.origin; xhr.timeout = 15 * 60 * 1000
    xhr.upload.onprogress = event => { watchIdle('上传连续 30 秒无进度，请检查网络或将文件保存到本机后重试'); if (event.lengthComputable) onProgress(event.loaded, event.total) }
    xhr.upload.onload = () => { watchIdle('服务器保存文件超时，请稍后检查素材列表或重试', 60000); onSent() }
    xhr.onload = () => {
      let data = {}; try { data = JSON.parse(xhr.responseText) } catch { /* Proxy errors may be HTML. */ }
      if (xhr.status >= 200 && xhr.status < 300) return finish(null, data)
      if (xhr.status === 401) window.dispatchEvent(new Event('lotus:session-expired'))
      finish(Object.assign(new Error(data.error || (xhr.status === 413 ? '文件超过上传大小限制，请压缩后再上传' : `上传失败（${xhr.status}），可重试`)), { status: xhr.status }))
    }
    xhr.onerror = () => finish(new Error('网络连接中断，请检查网络后重试'))
    xhr.ontimeout = () => finish(new Error('上传超时，请检查网络后重试'))
    xhr.onabort = () => finish(new DOMException('已取消上传', 'AbortError'))
    signal?.addEventListener('abort', abort, { once: true })
    watchIdle('读取或发送文件超时，请检查网络或将文件保存到本机后重试')
    xhr.send(body)
  })
}

export async function request(url, options = {}) {
  const { body, ...rest } = options
  const isForm = body instanceof FormData
  const response = await fetch(url, {
    credentials: 'same-origin', signal: AbortSignal.timeout(120000), ...rest,
    headers: { ...(!isForm && body ? { 'Content-Type': 'application/json' } : {}), ...rest.headers },
    body: body ? isForm ? body : JSON.stringify(body) : undefined,
  })
  if (!response.ok) {
    const data = await response.json().catch(() => ({}))
    if (response.status === 401 && !['/api/login', '/api/register', '/api/setup'].includes(url)) window.dispatchEvent(new Event('lotus:session-expired'))
    throw Object.assign(new Error(data.error || `请求失败（${response.status}）`), { status: response.status })
  }
  return response.json()
}
