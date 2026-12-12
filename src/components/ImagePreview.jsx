import React, { useEffect, useRef, useState } from 'react'
import { assetPreviewUrl, assetThumbnailUrl, fileUrl, uploadImageVariants } from '../lib/files.js'
import { captureImageVariants } from '../lib/image-preview.js'
import { getState } from '../lib/store.js'
import { fmtSize } from '../lib/util.js'

export default function ImagePreview({ a }) {
  const [original, setOriginal] = useState(false), [zoom, setZoom] = useState(1)
  const [failed, setFailed] = useState(() => new Set()), [loaded, setLoaded] = useState(null), [attempt, setAttempt] = useState(0)
  const alive = useRef(true), backfilling = useRef(false)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const preview = assetPreviewUrl(a), thumbnail = assetThumbnailUrl(a), full = fileUrl(a.id)
  const reduced = [preview, thumbnail].find(url => url && !failed.has(url))
  const url = original ? full : reduced
  const broken = url && failed.has(url)
  const onLoad = async e => {
    const image = e.currentTarget
    setLoaded(url)
    if (!original || backfilling.current || (a.thumbAt && a.previewAt)) return
    const state = getState(), me = state.members.find(m => m.id === state.meId)
    if (a.uploader !== state.meId && me?.accountRole !== 'admin') return
    backfilling.current = true
    try {
      const variants = await captureImageVariants(image)
      if (!alive.current || getState().meId !== state.meId) return
      if (getState().assets.find(item => item.id === a.id)?.thumbAt) delete variants.thumbnail
      await uploadImageVariants(a.id, variants, state.meId)
    } catch { /* An optional derivative failure must not hide the original. */ }
    finally { backfilling.current = false }
  }
  return <div className="viewer img image-preview" data-resolution={original ? 'original' : url === preview ? 'preview' : 'thumbnail'} onWheel={e => setZoom(z => Math.min(6, Math.max(0.3, z - e.deltaY * 0.001)))}>
    {url && !broken && <img key={url + ':' + attempt} src={url} alt={a.name} style={{ transform: `scale(${zoom})` }} onLoad={onLoad} onDoubleClick={() => setZoom(zoom === 1 ? 2 : 1)} onError={() => setFailed(s => new Set(s).add(url))} />}
    {(!url || broken || loaded !== url) && <div className="image-load-status" role="status">
      {!url ? '这张图片尚无预览图，可按需查看原图。' : broken ? '图片加载失败，请重试。' : original ? '正在加载原图…' : '正在加载预览图…'}
      {broken && <button className="btn sm" onClick={() => { setFailed(new Set()); setAttempt(n => n + 1) }}>重新加载</button>}
    </div>}
    <div className="image-resolution-controls">
      <span>{original ? '原图' : url === preview ? '清晰预览 · 最长边 1600px' : '缩略图'}</span>
      <button className="btn sm" onClick={() => { setOriginal(!original); setZoom(1) }}>{original ? '返回预览图' : `查看原图 · ${fmtSize(a.size)}`}</button>
    </div>
    <span className="zoom-tip">滚轮缩放 · 双击放大</span>
  </div>
}
