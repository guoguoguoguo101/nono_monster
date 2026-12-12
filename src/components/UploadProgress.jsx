import React, { useEffect, useState } from 'react'
import { useUploads, retryUpload, cancelUpload, clearFinishedUploads } from '../lib/upload-queue.js'
import { Icon } from './ui.jsx'
import { fmtSize } from '../lib/util.js'
import { useStore } from '../lib/store.js'

const labels = { queued: '等待上传', preparing: '正在准备文件', uploading: '上传中', saving: '正在保存', processing: '生成预览图', complete: '已完成', cancelled: '已取消', error: '上传失败' }
export default function UploadProgress() {
  const tasks = useUploads(), [collapsed, setCollapsed] = useState(false)
  const { maxUploadBytes } = useStore()
  const active = tasks.filter(task => !['complete', 'cancelled', 'error'].includes(task.phase))
  const failed = tasks.filter(task => task.phase === 'error')
  useEffect(() => { if (failed.length) setCollapsed(false) }, [failed.length])
  useEffect(() => { if (tasks.length) setCollapsed(false) }, [tasks.at(-1)?.id])
  useEffect(() => {
    if (active.length || failed.length || !tasks.length) return
    const timer = setTimeout(() => setCollapsed(true), 3000)
    return () => clearTimeout(timer)
  }, [active.length, failed.length, tasks.length])
  if (!tasks.length) return null
  const title = active.length ? `${active.length} 个文件正在上传${failed.length ? `，${failed.length} 个失败` : ''}` : failed.length ? `${failed.length} 个文件上传失败` : '上传完成'
  return <section className={'upload-panel' + (collapsed ? ' collapsed' : '')} aria-label="文件上传进度">
    <header className="upload-panel-head">
      <Icon n="upload" size={18} /><b aria-live="polite">{title}</b>
      <button className="upload-text-button" onClick={() => setCollapsed(!collapsed)} aria-expanded={!collapsed}>{collapsed ? '展开' : '收起'}</button>
      {!active.length && !failed.length && <button className="icon-btn" aria-label="关闭上传进度" onClick={clearFinishedUploads}><Icon n="x" size={16} /></button>}
    </header>
    {!collapsed && <>
      <div className="upload-panel-list">{tasks.map(task => {
        const percent = task.total ? Math.min(100, Math.floor(task.loaded / task.total * 100)) : 0
        const transferring = task.phase === 'uploading'
        const cancellable = ['queued', 'preparing', 'uploading', 'error'].includes(task.phase)
        const eta = task.speed > 0 ? Math.max(1, Math.ceil((task.total - task.loaded) / task.speed)) : null
        return <div key={task.id} className={'upload-row ' + task.phase} data-upload-name={task.name}>
          <div className="upload-row-title"><b title={task.name}>{task.name}</b><span>{labels[task.phase]}</span></div>
          <div className="upload-row-origin">{task.source === 'canvas' ? '画布' : task.source === 'chat' ? '对话附件' : '素材库'}{task.project ? ` · ${task.project}` : ''}</div>
          {!['error', 'cancelled'].includes(task.phase) && <div className={'upload-track' + (['preparing','saving','processing'].includes(task.phase) ? ' indeterminate' : '')} role="progressbar" aria-label={'上传 ' + task.name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={['preparing','saving','processing'].includes(task.phase) ? undefined : percent}><i style={{ width: percent + '%' }} /></div>}
          <div className="upload-row-detail"><span>{task.error || task.note || (transferring ? `${fmtSize(task.loaded)} / ${fmtSize(task.total)} · ${percent}%` : fmtSize(task.total))}</span><div>
            {transferring && task.speed > 0 && <small>{fmtSize(task.speed)}/s{eta ? ` · 约 ${eta >= 60 ? Math.ceil(eta / 60) + ' 分钟' : eta + ' 秒'}` : ''}</small>}
            {task.phase === 'error' && <button className="upload-text-button" onClick={() => retryUpload(task.id)}>重试</button>}
            {cancellable && <button className="upload-text-button" onClick={() => cancelUpload(task.id)}>取消</button>}
          </div></div>
        </div>
      })}</div>
      <footer>单个文件最多 {Math.round(maxUploadBytes / 1024 / 1024)} MB <button className="upload-text-button" onClick={clearFinishedUploads}>清除已结束</button></footer>
    </>}
  </section>
}
