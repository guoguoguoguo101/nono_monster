import React, { useState } from 'react'
import { useStore, setAssetProjects } from '../lib/store.js'
import { assetProjectIds } from '../../shared/asset-projects.js'
import { Modal, toast } from './ui.jsx'
import { openCanvas } from '../lib/router.js'

export function ProjectTagLinks({ asset, onNavigate }) {
  const { canvases } = useStore()
  return <div className="asset-project-tags">{assetProjectIds(asset).map(id => {
    const canvas = canvases.find(c => c.id === id)
    return canvas ? <button key={id} className="project-badge" title={'打开画布：' + canvas.title} onClick={e => { e.stopPropagation(); onNavigate?.(); openCanvas(id,asset.id) }}>{canvas.title}{canvas.trashed ? '（回收站）' : ''}</button> : null
  })}</div>
}
export default function ProjectTagsEditor({ ids, selectedIds = [], onClose }) {
  const s = useStore(), [selected, setSelected] = useState(selectedIds), [busy, setBusy] = useState(false)
  const me = s.members.find(m => m.id === s.meId)
  const available = s.canvases.filter(c => !c.trashed && (me?.accountRole === 'admin' || c.author === s.meId || c.visibility !== 'private' || c.collaborators?.[s.meId] === 'editor'))
  const save = async () => {
    setBusy(true)
    try { if (await setAssetProjects(ids, selected)) { toast('已更新项目标签'); onClose() } }
    finally { setBusy(false) }
  }
  return <Modal className="project-tags-dialog" onClose={() => !busy && onClose()} width={480}>
    <div data-page-dialog="true" role="dialog" aria-modal="true" aria-label="关联多个项目"><div className="modal-head"><h3>关联项目 · {ids.length} 项素材</h3></div>
      <div className="modal-body"><p>可以选择多个项目。关联后，各项目中有权限的成员可查看这些素材。</p><div className="project-tag-choices">{available.map(c => <label key={c.id}><input type="checkbox" checked={selected.includes(c.id)} onChange={e => setSelected(v => e.target.checked ? [...v, c.id] : v.filter(id => id !== c.id))} />{c.title}</label>)}</div><small>本次保存会替换所选素材的项目标签。</small></div>
      <div className="modal-foot"><button className="btn" disabled={busy} onClick={onClose}>取消</button><button className="btn primary" disabled={busy} onClick={save}>{busy ? '保存中…' : '保存项目标签'}</button></div>
    </div>
  </Modal>
}
