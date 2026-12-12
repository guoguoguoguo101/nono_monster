async function resizeImage(image, edge, type, quality, opaque = false) {
  const w = image.naturalWidth || image.width, h = image.naturalHeight || image.height
  const scale = Math.min(1, edge / Math.max(w, h))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(w * scale)); canvas.height = Math.max(1, Math.round(h * scale))
  const ctx = canvas.getContext('2d')
  if (opaque) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height) }
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('图片预览生成失败')), type, quality))
}
export const captureImagePoster = image => resizeImage(image, 640, 'image/jpeg', 0.78, true)
export const captureImageVariants = async image => {
  const thumbnail = await captureImagePoster(image)
  let preview = await resizeImage(image, 1600, 'image/webp', 0.8)
  if (preview.type !== 'image/webp') preview = await resizeImage(image, 1600, 'image/jpeg', 0.8, true)
  return { thumbnail, preview }
}
let imageQueue = Promise.resolve()
export function createImageVariants(file) {
  const task = imageQueue.then(async () => {
    const bitmap = await createImageBitmap(file)
    try { return await captureImageVariants(bitmap) } finally { bitmap.close() }
  })
  imageQueue = task.catch(() => {})
  return task
}
