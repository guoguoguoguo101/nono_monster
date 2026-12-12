import { AssetRecordType, createShapeId } from 'tldraw'
import { saveFile, saveFiles, getBlobUrl, assetThumbnailUrl, assetPreviewUrl } from '../lib/files.js'
import { getState } from '../lib/store.js'
import { assetSource, assetIdFromSource } from '../../shared/assets.js'

/** Stable asset: URLs are accepted by tldraw and resolved to authenticated same-origin files. */
export const makeAssetStore = (canvasId) => ({
  async upload(asset, file) {
    const m = await saveFile(file, { source: 'canvas', canvasId })
    return { src: assetSource(m.id) }
  },
  async resolve(asset, context) {
    const src = asset.props.src
    const id = assetIdFromSource(src)
    if (id) {
      const meta = getState().assets.find(a => a.id === id)
      const poster = assetThumbnailUrl(meta)
      const preview = assetPreviewUrl(meta)
      const renderedEdge = Math.max(asset.props.w || 0, asset.props.h || 0) * (context?.steppedScreenScale ?? 1) * (context?.dpr ?? 1)
      if (asset.type === 'image' && !asset.props.isAnimated && meta?.type !== 'image/gif' && !context?.shouldResolveToOriginal) {
        if (poster && renderedEdge <= 640) return poster
        if (preview && renderedEdge <= 1600) return preview
      }
      return getBlobUrl(id)
    }
    return src
  },
})

export function placeAsset(editor, meta, point) {
  if (meta.trashed) throw new Error('请先从回收站恢复素材')
  const x = point.x, y = point.y
  if (meta.kind === 'image') {
    const aid = AssetRecordType.createId(meta.id)
    if (!editor.getAsset(aid)) {
      editor.createAssets([{
        id: aid, typeName: 'asset', type: 'image', meta: {},
        props: { name: meta.name, src: assetSource(meta.id), w: meta.w, h: meta.h, mimeType: meta.type, isAnimated: false },
      }])
    }
    const k = Math.min(1, 460 / meta.w)
    const id = createShapeId()
    editor.createShape({ id, type: 'image', x, y, props: { assetId: aid, w: meta.w * k, h: meta.h * k } })
    return id
  }
  const id = createShapeId()
  editor.createShape({
    id, type: 'file-card', x, y,
    props: { w: 260, h: 120, assetId: meta.id, name: meta.name, kind: meta.kind, size: meta.size },
  })
  return id
}

export async function placeFiles(editor, files, canvasId, point) {
  const c = point || editor.getViewportPageBounds().center
  const metas = await saveFiles(files, { source: 'canvas', canvasId })
  const ids = []
  let cx = c.x - 120
  metas.forEach((m) => {
    ids.push(placeAsset(editor, m, { x: cx, y: c.y - 60 }))
    cx += (m.kind === 'image' ? Math.min(460, m.w) : 260) + 30
  })
  editor.select(...ids)
  return metas
}

/** 注册：粘贴 / 拖入的任何文件都走我们自己的流程（入素材库 + 上画布） */
export function registerHandlers(editor, canvasId) {
  editor.registerExternalContentHandler('files', async ({ point, files }) => {
    await placeFiles(editor, files, canvasId, point)
  })
}
