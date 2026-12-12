import { modelFormat } from '../../shared/model-formats.js'

let engine
export function prepareModelViewer() {
  return engine ||= import('@google/model-viewer').then(({ ModelViewerElement }) => {
    ModelViewerElement.dracoDecoderLocation = '/model-decoders/draco/'
    ModelViewerElement.ktx2TranscoderLocation = '/model-decoders/basis/'
    ModelViewerElement.meshoptDecoderLocation = '/model-decoders/meshopt_decoder.js'
    ModelViewerElement.modelCacheSize = 2
    return ModelViewerElement
  }).catch(error => { engine = null; throw error })
}
export async function captureModelPoster(viewer) {
  await viewer.updateComplete
  viewer.dismissPoster(); viewer.jumpCameraToGoal?.()
  // "load" means parsed, not painted. In particular an offscreen eager viewer
  // only receives its first rendered frame on a later animation tick.
  for (let attempt = 0; attempt < 30; attempt++) {
    if (!viewer.isConnected) throw new Error('模型预览已关闭')
    await new Promise(resolve => {
      let finished = false
      const done = () => { if (!finished) { finished = true; clearTimeout(timer); resolve() } }
      const timer = setTimeout(done, 150)
      requestAnimationFrame(() => requestAnimationFrame(done))
    })
    const bitmap = await createImageBitmap(await viewer.toBlob({ mimeType: 'image/png', idealAspect: true }))
    try {
      const canvas = document.createElement('canvas'), scale = Math.min(1, 640 / Math.max(bitmap.width, bitmap.height))
      canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale))
      const ctx = canvas.getContext('2d'); ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data
      let painted = 0
      for (let i = 3; i < pixels.length; i += 16) if (pixels[i] > 10) painted++
      if (!painted) continue
      ctx.globalCompositeOperation = 'destination-over'; ctx.fillStyle = '#eef2fb'; ctx.fillRect(0, 0, canvas.width, canvas.height)
      return await new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('无法生成预览图')), 'image/jpeg', 0.78))
    } finally { bitmap.close() }
  }
  throw new Error('模型尚未绘制完成，打开预览后可重新生成预览图')
}
let posterQueue = Promise.resolve()
export function createModelPoster(file) {
  const task = posterQueue.then(async () => {
    if (['fbx', 'obj', 'stl'].includes(modelFormat(file.name))) {
      const host = document.createElement('div')
      host.style.cssText = 'position:fixed;left:-10000px;top:0;width:640px;height:480px;pointer-events:none'
      document.body.append(host)
      let viewer
      try {
        const { createMultiModelViewer } = await import('./multi-model-viewer.js')
        viewer = createMultiModelViewer(host)
        await viewer.load(file, file.name, AbortSignal.timeout(30000))
        return await captureModelPoster(viewer)
      } finally { viewer?.dispose(); host.remove() }
    }
    await prepareModelViewer()
    const viewer = document.createElement('model-viewer'), url = URL.createObjectURL(file)
    viewer.style.cssText = 'position:fixed;left:-10000px;top:0;width:640px;height:480px;pointer-events:none;background:#eef2fb'
    viewer.setAttribute('loading', 'eager'); viewer.setAttribute('reveal', 'auto')
    viewer.setAttribute('interaction-prompt', 'none')
    try {
      await new Promise((resolve, reject) => {
        const finish = error => { clearTimeout(timer); viewer.removeEventListener('load', loaded); viewer.removeEventListener('error', failed); error ? reject(error) : resolve() }
        const loaded = () => finish(), failed = () => finish(new Error('模型暂时无法生成预览图'))
        const timer = setTimeout(() => finish(new Error('模型预览图生成超时')), 30000)
        viewer.addEventListener('load', loaded); viewer.addEventListener('error', failed)
        viewer.src = url; document.body.append(viewer)
      })
      return await captureModelPoster(viewer)
    } finally { viewer.remove(); URL.revokeObjectURL(url) }
  })
  posterQueue = task.catch(() => {})
  return task
}
