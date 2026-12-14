import React, { useEffect, useState } from 'react'
import { Modal, Icon, Avatar, toast } from './ui.jsx'
import { useStore, updateAsset, restoreAssets, memberOf } from '../lib/store.js'
import { useBlobUrl, downloadFile } from '../lib/files.js'
import { KINDS, fmtSize, timeAgo } from '../lib/util.js'
import ModelPreview from './ModelPreview.jsx'
import TextPreview, { isTextAsset } from './TextPreview.jsx'
import ImagePreview from './ImagePreview.jsx'
import DocumentPreview, { isHtmlAsset, isWordAsset } from './DocumentPreview.jsx'
import ResizeHandle, { usePanelWidth } from './ResizeHandle.jsx'
import { useAssetTrash } from '../lib/asset-actions.js'
import ProjectTagsEditor, { ProjectTagLinks } from './ProjectTags.jsx'
import { assetProjectIds } from '../../shared/asset-projects.js'
import { request } from '../lib/api.js'
import { openCanvas } from '../lib/router.js'

function Viewer({ a }) {
  const url = useBlobUrl(a.id)
  if (a.trashed) return <div className="viewer-empty"><Icon n="trash" size={38} /><b>素材在回收站</b><p>恢复后可继续预览，画布上的关联仍保留。</p></div>
  if (!url) return <div className="viewer-empty">加载中…</div>
  if (a.kind === 'image') return <ImagePreview key={a.id} a={a} />
  if (a.kind === 'pdf') return <iframe className="viewer pdf" src={url} title={a.name} />
  if (a.kind === 'model') return <ModelPreview key={a.id} a={a} />
  if (a.kind === 'video') return <video className="viewer" src={url} controls />
  if (isWordAsset(a)) return <DocumentPreview key={a.id} asset={a} />
  if (/\.doc$/i.test(a.name)) return <div className="viewer-empty">旧版 .doc 可下载查看，另存为 .docx 后可在线预览。</div>
  if (isHtmlAsset(a)) return <DocumentPreview key={a.id} asset={a} html />
  if (isTextAsset(a)) return <TextPreview key={a.id} a={a} />
  return <div className="viewer-empty"><Icon n="file" size={44} /><p>此类型暂不支持在线预览，可下载后打开</p></div>
}
export default function Preview({ id, list, onClose, onChange }) {
  const s = useStore(), trash = useAssetTrash(), a = s.assets.find(x => x.id === id)
  const ids = list || [id], idx = ids.indexOf(id)
  const [tag, setTag] = useState(''), [name, setName] = useState(''), [projectEditor, setProjectEditor] = useState(false), [references, setReferences] = useState(null)
  const detailWidth = usePanelWidth('nono:preview-side-width', 290, 240, 460)
  const me = s.members.find(m => m.id === s.meId), canManage = a && (a.uploader === s.meId || me?.accountRole === 'admin')
  useEffect(() => setName(a?.name || ''), [a?.id])
  useEffect(() => { let active = true; setReferences(null); request('/api/files/' + id + '/references').then(data => { if (active) setReferences(data) }).catch(() => {}); return () => { active = false } }, [id, s.revision])
  useEffect(() => {
    const key = e => {
      if (document.querySelector('[data-page-dialog]') || ['INPUT','TEXTAREA','SELECT'].includes(e.target.tagName)) return
      if (e.key === 'ArrowRight' && idx < ids.length - 1) onChange(ids[idx+1])
      if (e.key === 'ArrowLeft' && idx > 0) onChange(ids[idx-1])
    }
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key)
  }, [idx, ids.join()])
  if (!a) return null
  const kind = KINDS[a.kind] || KINDS.other
  const addTag = () => { const tags = tag.split(/[,，]/).map(t => t.trim()).filter(Boolean); if (tags.length) updateAsset(a.id, { tags: [...new Set([...a.tags, ...tags])] }); setTag('') }
  return <Modal onClose={onClose} width="min(1280px, 94vw)" className="preview">
    <div className="pv-main"><Viewer a={a} />
      {idx > 0 && <button className="pv-nav l" onClick={() => onChange(ids[idx-1])}><Icon n="back" /></button>}
      {idx >= 0 && idx < ids.length-1 && <button className="pv-nav r" onClick={() => onChange(ids[idx+1])}><Icon n="next" /></button>}
    </div>
    <aside className="pv-side" style={{ width: detailWidth.width }}>
      <ResizeHandle panel={detailWidth} label="调整文件信息栏宽度" />
      <div className="pv-head"><span className="kind-dot" style={{ background: kind.color }} />{kind.label}<button className="icon-btn" aria-label="关闭文件预览" onClick={onClose}><Icon n="x" /></button></div>
      <input className="pv-name" readOnly={!!a.trashed} value={name} onChange={e => setName(e.target.value)} onBlur={() => !a.trashed && name.trim() && updateAsset(a.id, { name: name.trim() })} />
      <dl className="kv"><dt>大小</dt><dd>{fmtSize(a.size)}</dd>{a.w && <><dt>尺寸</dt><dd>{a.w} × {a.h}</dd></>}<dt>上传者</dt><dd><Avatar id={a.uploader} size={18} /> {memberOf(s,a.uploader).name}</dd><dt>时间</dt><dd>{timeAgo(a.createdAt)}</dd></dl>
      <div className="asset-project-field"><span>项目标签</span><ProjectTagLinks asset={a} onNavigate={onClose} />{canManage && !a.trashed && <button className="btn sm" onClick={() => setProjectEditor(true)}>管理项目标签</button>}</div>
      {!!references?.canvases.length && <div className="asset-project-field"><span>关联画布</span>{references.canvases.map(c => <button className="btn sm" key={c.id} disabled={c.trashed} onClick={() => { onClose(); openCanvas(c.id,a.id) }}>{c.placed ? '定位到画布：' : '打开项目：'}{c.title}</button>)}</div>}
      <div className="pv-label">标签</div><div className="tag-list">{a.tags.map(t => <span key={t} className="tagchip">{t}{!a.trashed && <button onClick={() => updateAsset(a.id,{tags:a.tags.filter(x=>x!==t)})}>×</button>}</span>)}{!a.trashed && <input value={tag} onChange={e=>setTag(e.target.value)} onKeyDown={e=>e.key==='Enter'&&addTag()} placeholder="+ 多个标签可用逗号分隔" />}</div>
      <div className="pv-actions">
        {!a.trashed && <button className="btn" onClick={()=>downloadFile(a.id)}><Icon n="download" size={15}/>下载</button>}
        {!a.trashed && <button className="btn" onClick={()=>updateAsset(a.id,{starred:!a.starred})}><Icon n="star" size={15}/>{a.starred?'取消收藏':'收藏'}</button>}
        {canManage && (a.trashed ? <button className="btn primary" onClick={()=>restoreAssets([a.id])}>恢复素材</button> : <button className="btn danger" disabled={trash.busy} onClick={async()=>{if(await trash.moveToTrash([a.id])){toast('已移到回收站');onClose()}}}><Icon n="trash" size={15}/>移到回收站</button>)}
      </div>
    </aside>
    {projectEditor && <ProjectTagsEditor ids={[a.id]} selectedIds={assetProjectIds(a)} onClose={()=>setProjectEditor(false)} />}
  </Modal>
}
