import React, { useEffect, useRef, useState } from 'react'
import { assetThumbnailUrl, uploadAssetThumbnail } from '../lib/files.js'
import { loadModelFile } from '../lib/model-cache.js'
import { captureModelPoster } from '../lib/model-renderer.js'
import { getState } from '../lib/store.js'
import { fmtSize } from '../lib/util.js'
import { modelFormat, ALTERNATE_MODEL_PREVIEW_MAX_BYTES } from '../../shared/model-formats.js'

export default function MultiModelPreview({ a }) {
  const host = useRef(null), stage = useRef(null), active = useRef(null)
  const [attempt, setAttempt] = useState(0), [posterState, setPosterState] = useState({})
  const [state, setState] = useState({ phase: 'download', loaded: 0, total: a.size })
  useEffect(() => {
    const controller = new AbortController(); active.current = controller
    let mounted = true, currentStage
    setState({ phase: 'download', loaded: 0, total: a.size }); setPosterState({})
    const start = async () => {
      if (a.size > ALTERNATE_MODEL_PREVIEW_MAX_BYTES) throw new Error('此格式的在线预览暂限 32 MB，较大模型请转为 GLB；原文件仍可下载。')
      const [{ createMultiModelViewer }, blob] = await Promise.all([
        import('../lib/multi-model-viewer.js'),
        loadModelFile(a.id, { signal: controller.signal, onProgress: progress => { if (mounted && !controller.signal.aborted) setState({ phase: progress.loaded === progress.total ? 'render' : 'download', ...progress }) } }),
      ])
      controller.signal.throwIfAborted()
      if (!mounted) return
      currentStage = createMultiModelViewer(host.current); stage.current = currentStage
      setState(s => ({ ...s, phase: 'render' }))
      await currentStage.load(blob, a.name, controller.signal)
      controller.signal.throwIfAborted()
      if (!mounted) return
      setState(s => ({ ...s, phase: 'ready', warning: currentStage.warning }))
      const account = getState(), asset = account.assets.find(item => item.id === a.id), me = account.members.find(m => m.id === account.meId)
      if (asset && !asset.thumbAt && (asset.uploader === account.meId || me?.accountRole === 'admin')) {
        try {
          const poster = await captureModelPoster(currentStage)
          if (mounted && !controller.signal.aborted && getState().meId === account.meId && !getState().assets.find(item => item.id === a.id)?.thumbAt) await uploadAssetThumbnail(a.id, poster)
        } catch { /* Saving an optional poster must not hide the model. */ }
      }
    }
    start().catch(error => {
      currentStage?.dispose()
      if (mounted && error.name !== 'AbortError') setState(s => ({ ...s, phase: 'error', message: /[\u3400-\u9fff]/.test(error.message || '') ? error.message : `${modelFormat(a.name)?.toUpperCase() || '3D'} 模型加载或解析失败，请重试或重新导出为 GLB。` }))
    })
    return () => { mounted = false; controller.abort(); currentStage?.dispose(); stage.current = null }
  }, [a.id, attempt])
  const account = getState(), me = account.members.find(m => m.id === account.meId), canSetPoster = a.uploader === account.meId || me?.accountRole === 'admin'
  const regenerate = async () => {
    if (posterState.busy || !stage.current) return
    const currentStage = stage.current, userId = account.meId
    setPosterState({ busy: true })
    try {
      const blob = await captureModelPoster(currentStage)
      if (!currentStage.isConnected || getState().meId !== userId) return
      await uploadAssetThumbnail(a.id, blob); setPosterState({ message: '预览图已更新' })
    } catch (error) { setPosterState({ error: error.message || '生成失败，请重试' }) }
  }
  const waiting = ['download', 'render'].includes(state.phase), poster = assetThumbnailUrl(a), percent = state.total ? Math.min(100, Math.round(state.loaded / state.total * 100)) : 0
  return <div className="viewer model model-preview" data-format={modelFormat(a.name)} data-phase={state.phase}>
    {poster && state.phase !== 'ready' && <img className="model-poster" src={poster} alt={a.name + ' 预览图'} />}
    <div ref={host} className="multi-model-surface" style={{ width: '100%', height: '100%', opacity: state.phase === 'ready' ? 1 : 0 }} aria-label={a.name + ' 3D 预览'} />
    {state.phase !== 'ready' && <div className="model-loading" role="status" aria-live="polite">
      <b>{state.phase === 'download' ? '正在加载 3D 模型' : state.phase === 'render' ? '正在解析与绘制模型' : state.phase === 'cancelled' ? '已停止加载' : '暂时无法预览'}</b>
      {waiting ? <>
        <div className="model-progress" role="progressbar" aria-label="模型下载进度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}><i style={{ width: percent + '%' }} /></div>
        <span>{state.phase === 'download' ? `${fmtSize(state.loaded)} / ${fmtSize(state.total || a.size)} · ${percent}%` : '文件已就绪，正在准备模型…'}</span>
        <button className="btn sm" onClick={() => { active.current?.abort(); stage.current?.dispose(); setState(s => ({ ...s, phase: 'cancelled' })) }}>停止加载</button>
      </> : <><span>{state.message || '需要查看时可重新加载，原文件保持完整。'}</span><button className="btn primary sm" onClick={() => setAttempt(n => n + 1)}>重新加载</button></>}
    </div>}
    {state.phase === 'ready' && <>
      {state.warning && <span className="multi-model-notice" role="note">{state.warning}</span>}
      {canSetPoster && <div className="model-poster-actions"><button className="btn sm" disabled={posterState.busy} onClick={regenerate}>{posterState.busy ? '正在生成预览图…' : '重新生成预览图'}</button>{(posterState.message || posterState.error) && <span role="status">{posterState.message || posterState.error}</span>}</div>}
      <span className="zoom-tip">拖动旋转 · 滚轮缩放 · 右键平移</span>
    </>}
  </div>
}
