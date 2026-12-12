import React, { useState } from 'react'
import { Layout, useShell } from '../components/Shell.jsx'
import CanvasThumb from '../components/CanvasThumb.jsx'
import { Icon, Empty, AssetThumb, toast } from '../components/ui.jsx'
import { useStore, restoreCanvas, deleteCanvas, restoreAssets, deleteAssets } from '../lib/store.js'
import { timeAgo, fmtSize } from '../lib/util.js'
import { usePageDialogs } from '../components/PageDialogs.jsx'
import { ProjectTagLinks } from '../components/ProjectTags.jsx'

export default function Trash() {
  const s = useStore(), shell = useShell(), dialogs = usePageDialogs(), [busy, setBusy] = useState(false), [selected, setSelected] = useState([])
  const me = s.members.find(m => m.id === s.meId)
  const canvases = s.canvases.filter(c=>c.trashed).sort((a,b)=>b.trashed-a.trashed)
  const assets = s.assets.filter(a=>a.trashed).sort((a,b)=>b.trashed-a.trashed)
  const owned = assets.filter(a=>a.uploader===s.meId||me?.accountRole==='admin')
  const purge = async ids => {
    if (busy || !ids.length || !await dialogs.confirm({title:`永久删除 ${ids.length} 项素材？`,description:'此操作无法恢复。原文件、小图和中图会一并删除，所有画布中的对应元素也会真正移除。',confirmText:'永久删除',danger:true})) return
    setBusy(true)
    try { if(await deleteAssets(ids)){setSelected([]);toast('素材已永久删除')}} finally{setBusy(false)}
  }
  const clear = async () => {
    if(!await dialogs.confirm({title:'清空可管理的回收站内容？',description:`将永久删除 ${owned.length} 项素材与 ${canvases.filter(c=>c.author===s.meId||me?.accountRole==='admin').length} 个项目。素材关联的画布元素也会移除，操作不可恢复。`,confirmText:'清空回收站',danger:true}))return
    setBusy(true)
    try {for(let i=0;i<owned.length;i+=100)await deleteAssets(owned.slice(i,i+100).map(a=>a.id));for(const c of canvases.filter(c=>c.author===s.meId||me?.accountRole==='admin'))await deleteCanvas(c.id);setSelected([])}finally{setBusy(false)}
  }
  return <Layout active="trash"><div className="page"><header className="page-head slim"><h1 className="h2">回收站</h1>{!!(assets.length+canvases.length)&&<button className="btn danger" disabled={busy} onClick={clear}>清空回收站</button>}</header>
    {!assets.length&&!canvases.length&&<Empty icon="trash" title="回收站是空的"/>}
    {!!assets.length&&<><h3>素材 · {assets.length}</h3><div className="asset-selection-bar"><button className="btn sm" onClick={()=>setSelected(owned.slice(0,100).map(a=>a.id))}>全选素材（最多100项）</button><span>已选 {selected.length} 项</span><button className="btn sm" disabled={busy||!selected.length} onClick={async()=>{if(await restoreAssets(selected))setSelected([])}}>恢复所选</button><button className="btn danger sm" disabled={busy||!selected.length} onClick={()=>purge(selected)}>永久删除所选</button></div>
      <div className="assets-grid">{assets.map(a=>{const manage=a.uploader===s.meId||me?.accountRole==='admin';return <article className="acard trash-asset" key={a.id}><button className="trash-preview" onClick={()=>shell.preview(a.id)}><AssetThumb a={a}/><b>{a.name}</b></button><small>{fmtSize(a.size)} · 移入于 {timeAgo(a.trashed)}</small><ProjectTagLinks asset={a}/>{manage&&<><label className="trash-select"><input type="checkbox" aria-label={'选择回收站素材 '+a.name} checked={selected.includes(a.id)} onChange={e=>setSelected(v=>e.target.checked?[...v,a.id].slice(0,100):v.filter(id=>id!==a.id))}/>选择</label><div className="row"><button className="btn sm" disabled={busy} onClick={()=>restoreAssets([a.id])}><Icon n="restore" size={14}/>恢复</button><button className="btn sm danger" disabled={busy} onClick={()=>purge([a.id])}>永久删除</button></div></>}</article>})}</div></>}
    {!!canvases.length&&<><h3>项目 · {canvases.length}</h3><div className="grid">{canvases.map(c=><article key={c.id} className="card trashed"><CanvasThumb canvas={c}/><div className="meta"><h3>{c.title}</h3><p className="desc">移入于 {timeAgo(c.trashed)}</p><div className="row"><button className="btn sm" onClick={()=>restoreCanvas(c.id)}>恢复</button><button className="btn sm danger" onClick={async()=>{if(await dialogs.confirm({title:`永久删除「${c.title}」？`,description:'项目画布将无法恢复，素材仍保留在素材库。',confirmText:'永久删除',danger:true}))await deleteCanvas(c.id)}}>永久删除</button></div></div></article>)}</div></>}
  </div></Layout>
}
