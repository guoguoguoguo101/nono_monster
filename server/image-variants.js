import sharp from 'sharp'
import { existsSync, renameSync, rmSync } from 'node:fs'
import path from 'node:path'
import { fail } from './validation.js'

sharp.concurrency(1)
sharp.cache({ memory: 16, files: 0, items: 16 })

// Header metadata does not require the browser to decode a local blob first.
export async function readImageDimensions(filename) {
  let timer
  try {
    const metadata = await Promise.race([
      sharp(filename, { limitInputPixels: 100_000_000, pages: 1 }).timeout({ seconds: 10 }).metadata(),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Metadata timeout')), 10000) }),
    ])
    const rotated = [5, 6, 7, 8].includes(metadata.orientation)
    const w = rotated ? metadata.height : metadata.width, h = rotated ? metadata.width : metadata.height
    if (!w || !h || w > 100000 || h > 100000 || w * h > 100_000_000) throw new Error('Invalid image dimensions')
    return { w, h }
  } catch { fail(415, '无法识别图片，请重新导出为 JPG、PNG 或 WebP 后上传', 'INVALID_IMAGE') }
  finally { clearTimeout(timer) }
}

// Old and Agent-uploaded images are resized from server disk, never via a public download.
export function createImageVariants({ repo, uploads, directory, tmp, notify }) {
  const pending = new Map()
  let queue = Promise.resolve()
  const ready = asset => asset?.thumbAt && asset?.previewAt && existsSync(path.join(directory, asset.id)) && existsSync(path.join(directory, asset.id + '.preview'))
  const ensure = async input => {
    if (input.kind !== 'image' || ready(input)) return input
    if (pending.has(input.id)) return pending.get(input.id)
    if (pending.size >= 64) fail(429, '图片预览生成繁忙，请稍后重试')
    const task = queue.then(async () => {
      const asset = repo.get('assets', input.id)
      if (!asset) fail(404, '图片已删除')
      if (ready(asset)) return asset
      const thumbnail = path.join(directory, asset.id), preview = path.join(directory, asset.id + '.preview')
      const thumbTmp = path.join(tmp, asset.id + '.thumb.tmp'), previewTmp = path.join(tmp, asset.id + '.preview.tmp')
      const needThumb = !asset.thumbAt || !existsSync(thumbnail), needPreview = !asset.previewAt || !existsSync(preview)
      try {
        const image = sharp(path.join(uploads, asset.id), { limitInputPixels: 40_000_000, pages: 1 }).rotate().timeout({ seconds: 20 })
        if (needThumb) await image.clone().resize(640, 640, { fit: 'inside', withoutEnlargement: true }).flatten({ background: '#ffffff' }).jpeg({ quality: 78 }).toFile(thumbTmp)
        if (needPreview) await image.clone().resize(1600, 1600, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 }).toFile(previewTmp)
        // Deletion/moves/metadata edits may have happened while native processing yielded.
        const current = repo.get('assets', asset.id)
        if (!current) fail(404, '图片已删除')
        const next = { ...current }, now = Date.now()
        // Keep the first generated URL stable while the browser is awaiting its response.
        if (needThumb && (!current.thumbAt || !existsSync(thumbnail))) { renameSync(thumbTmp, thumbnail); next.thumbAt = current.thumbAt || current.createdAt || now }
        if (needPreview && (!current.previewAt || !existsSync(preview))) { renameSync(previewTmp, preview); next.previewAt = current.previewAt || current.createdAt || now; next.previewType = 'image/webp' }
        repo.tx(() => { repo.put('assets', next); repo.touch() }); notify()
        return next
      } catch (error) {
        if (error.status) throw error
        fail(415, '图片暂不能生成预览，可按需查看原图')
      } finally { rmSync(thumbTmp, { force: true }); rmSync(previewTmp, { force: true }) }
    })
    queue = task.catch(() => {})
    pending.set(input.id, task)
    task.then(() => pending.delete(input.id), () => pending.delete(input.id))
    return task
  }
  return { ensure, drain: () => queue }
}
