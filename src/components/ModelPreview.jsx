import React, { useEffect, useRef, useState } from 'react'
import { assetThumbnailUrl, uploadAssetThumbnail } from '../lib/files.js'
import { loadModelFile } from '../lib/model-cache.js'
import { prepareModelViewer, captureModelPoster } from '../lib/model-renderer.js'
import { getState } from '../lib/store.js'
import { fmtSize } from '../lib/util.js'
import { modelFormat } from '../../shared/model-formats.js'
import MultiModelPreview from './MultiModelPreview.jsx'

export default function ModelPreview({ a }) {
  return ['fbx', 'obj', 'stl'].includes(modelFormat(a.name)) ? <MultiModelPreview a={a} /> : <GlbModelPreview a={a} />
}

function GlbModelPreview({ a }) {
  const viewer = useRef(null), active = useRef(null)
  const [attempt, setAttempt] = useState(0)
  const [posterState, setPosterState] = useState({})
  const [state, setState] = useState({ phase: 'download', loaded: 0, total: a.size })
  useEffect(() => {
    const controller = new AbortController(), element = viewer.current
    let objectUrl, mounted = true
    active.current = controller
    setState({ phase: 'download', loaded: 0, total: a.size })
    const fail = error => {
      if (mounted && error.name !== 'AbortError') setState(s => ({ ...s, phase: 'error', message: error.message || '模型无法预览，请检查文件或重试' }))
    }
    const loaded = async () => {
      if (!mounted || controller.signal.aborted) return
      setState(s => ({ ...s, phase: 'ready' }))
      const current = getState(), asset = current.assets.find(item => item.id === a.id)
      const me = current.members.find(m => m.id === current.meId)
      // Backfill older/Agent uploads once the authorized owner opens the model.
      if (asset && !asset.thumbAt && (asset.uploader === current.meId || me?.accountRole === 'admin')) {
        try {
          const poster = await captureModelPoster(element)
          if (mounted && getState().meId === current.meId && !getState().assets.find(item => item.id === a.id)?.thumbAt) await uploadAssetThumbnail(a.id, poster)
        } catch { /* Preview remains usable if saving the optional poster fails. */ }
      }
    }
    const failed = () => fail(new Error('模型解析失败，可重试或下载原文件查看'))
    element.addEventListener('load', loaded); element.addEventListener('error', failed)
    Promise.all([
      prepareModelViewer(),
      loadModelFile(a.id, { signal: controller.signal, onProgress: progress => {
        if (mounted) setState({ phase: progress.loaded === progress.total ? 'render' : 'download', ...progress })
      } }),
    ]).then(([, blob]) => {
      if (!mounted || controller.signal.aborted) return
      objectUrl = URL.createObjectURL(blob); element.src = objectUrl
      setState(s => ({ ...s, phase: 'render' }))
    }).catch(error => { controller.abort(); fail(error) })
    return () => {
      mounted = false; controller.abort()
      element.removeEventListener('load', loaded); element.removeEventListener('error', failed)
      element.removeAttribute('src')
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [a.id, attempt])
  const poster = assetThumbnailUrl(a)
  const percent = state.total ? Math.min(100, Math.round(state.loaded / state.total * 100)) : 0
  const waiting = state.phase === 'download' || state.phase === 'render'
  const account = getState(), me = account.members.find(m => m.id === account.meId)
  const canSetPoster = a.uploader === account.meId || me?.accountRole === 'admin'
  const regeneratePoster = async () => {
    if (posterState.busy) return
    const element = viewer.current, userId = account.meId
    setPosterState({ busy: true })
    try {
      const blob = await captureModelPoster(element)
      if (!element.isConnected || getState().meId !== userId) return
      await uploadAssetThumbnail(a.id, blob)
      setPosterState({ message: '预览图已更新' })
    } catch (error) { setPosterState({ error: error.message || '生成失败，请重试' }) }
  }
  return <div className="viewer model model-preview" data-phase={state.phase}>
    {poster && state.phase !== 'ready' && <img className="model-poster" src={poster} alt={a.name + ' 预览图'} />}
    <model-viewer ref={viewer} alt={a.name} camera-controls="" loading="eager" reveal="auto" interaction-prompt="none" shadow-intensity="0" style={{ width: '100%', height: '100%', opacity: state.phase === 'ready' ? 1 : 0 }} />
    {state.phase !== 'ready' && <div className="model-loading" role="status" aria-live="polite">
      <b>{state.phase === 'download' ? '正在加载 3D 模型' : state.phase === 'render' ? state.cached ? '正在打开缓存中的模型' : '正在准备模型' : state.phase === 'cancelled' ? '已停止加载' : '暂时无法预览'}</b>
      {waiting && <>
        <div className="model-progress" role="progressbar" aria-label="模型下载进度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}><i style={{ width: percent + '%' }} /></div>
        <span>{state.phase === 'download' ? `${fmtSize(state.loaded)} / ${fmtSize(state.total || a.size)} · ${percent}%` : '文件已就绪，正在解析与绘制…'}</span>
        <small>{state.phase === 'download' ? '首次打开需要下载完整模型；再次打开会优先复用缓存。' : '你可以先查看预览图。'}</small>
        <button className="btn sm" onClick={() => { active.current?.abort(); setState(s => ({ ...s, phase: 'cancelled' })) }}>停止加载</button>
      </>}
      {!waiting && <><span>{state.message || '需要查看时可重新加载，原文件保持完整。'}</span><button className="btn primary sm" onClick={() => setAttempt(n => n + 1)}>重新加载</button></>}
    </div>}
    {state.phase === 'ready' && <>
      {canSetPoster && <div className="model-poster-actions"><button className="btn sm" disabled={posterState.busy} onClick={regeneratePoster}>{posterState.busy ? '正在生成预览图…' : '重新生成预览图'}</button>{(posterState.message || posterState.error) && <span role="status">{posterState.message || posterState.error}</span>}</div>}
      <span className="zoom-tip">拖动旋转 · 滚轮缩放</span>
    </>}
  </div>
}
