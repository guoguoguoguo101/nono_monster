// Read at most 64 KiB locally. This never decodes pixels or makes a network request.
export async function checkImageHeader(file, signal) {
  if (!/^image\/(jpeg|png|gif|webp|avif|bmp)$/i.test(file.type)) return
  const bytes = await new Promise((resolve, reject) => {
    const reader = new FileReader()
    let settled = false, timer
    const finish = (error, result) => {
      if (settled) return
      settled = true; clearTimeout(timer); signal?.removeEventListener('abort', abort)
      reader.onload = reader.onerror = reader.onabort = null
      if (reader.readyState === 1) reader.abort()
      error ? reject(error) : resolve(result)
    }
    const abort = () => finish(new DOMException('已取消上传', 'AbortError'))
    if (signal?.aborted) return abort()
    signal?.addEventListener('abort', abort, { once: true })
    timer = setTimeout(() => finish(new Error('读取本地文件超时，请先将文件保存到本机磁盘再重试')), 5000)
    reader.onload = () => finish(null, new Uint8Array(reader.result))
    reader.onerror = () => finish(new Error('无法读取本地文件，请重新保存文件后再上传'))
    reader.onabort = abort
    try { reader.readAsArrayBuffer(file.slice(0, 65536)) } catch { finish(new Error('无法读取本地文件，请重新选择文件')) }
  })
  const text = (start, end) => String.fromCharCode(...bytes.subarray(start, end))
  const valid = file.type === 'image/jpeg' ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 :
    file.type === 'image/png' ? bytes.length >= 24 && bytes[0] === 137 && text(1, 4) === 'PNG' && text(12, 16) === 'IHDR' :
    file.type === 'image/gif' ? bytes.length >= 10 && /^GIF8[79]a$/.test(text(0, 6)) :
    file.type === 'image/webp' ? bytes.length >= 30 && text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP' :
    file.type === 'image/bmp' ? bytes.length >= 26 && text(0, 2) === 'BM' :
    bytes.length >= 16 && text(4, 8) === 'ftyp' && /avif|avis/.test(text(8, Math.min(64, bytes.length)))
  if (!valid) throw new Error('图片文件头与格式不符，可能已损坏，请重新导出后上传')
}
