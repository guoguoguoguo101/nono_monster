import React, { createContext, useContext, useEffect, useMemo, useState } from 'react'
import { Toasts, Icon, Avatar, Logo, Modal, NonoMascot } from './ui.jsx'
import Preview from './Preview.jsx'
import { useStore, useMe, createCanvas } from '../lib/store.js'
import { openCanvas } from '../lib/router.js'
import UploadProgress from './UploadProgress.jsx'

const Ctx = createContext(null)
export const useShell = () => useContext(Ctx)

function NewProject({ onClose }) {
  const [title, setTitle] = useState('')
  const [desc, setDesc] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async () => {
    if (busy) return
    setBusy(true)
    const id = await createCanvas({ title: title.trim(), desc: desc.trim() })
    setBusy(false)
    if (id) { onClose(); openCanvas(id) }
  }
  return (
    <Modal onClose={onClose} width={460}>
      <div className="modal-head"><h3>新建项目</h3><button className="icon-btn" onClick={onClose}><Icon n="x" /></button></div>
      <div className="modal-body project-form">
        <label className="project-form-field">
          <span>项目名称</span>
          <input autoFocus className="input lg" value={title} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && submit()} />
        </label>
        <label className="project-form-field">
          <span>项目描述</span>
          <input className="input" value={desc} onChange={(e) => setDesc(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && submit()} />
        </label>
      </div>
      <div className="modal-foot"><button className="btn" onClick={onClose}>取消</button><button disabled={busy} className="btn primary" onClick={submit}>{busy ? '创建中…' : '创建并打开'}</button></div>
    </Modal>
  )
}

/** 全局：文件预览、新建项目弹窗、提示 */
export function ShellProvider({ children }) {
  const [pv, setPv] = useState(null)
  const [newOpen, setNewOpen] = useState(false)
  useEffect(() => {
    const f = (e) => setPv({ id: e.detail.id, list: e.detail.list })
    window.addEventListener('lotus:preview', f)
    return () => window.removeEventListener('lotus:preview', f)
  }, [])
  const shell = useMemo(() => ({ preview: (id, list) => setPv({ id, list }), openNew: () => setNewOpen(true) }), [])
  return (
    <Ctx.Provider value={shell}>
      {children}
      {pv && <Preview id={pv.id} list={pv.list} onClose={() => setPv(null)} onChange={(id) => setPv({ ...pv, id })} />}
      {newOpen && <NewProject onClose={() => setNewOpen(false)} />}
      <Toasts />
      <UploadProgress />
    </Ctx.Provider>
  )
}

const NAV = [
  ['home', '项目', 'grid', '/'],
  ['assets', '素材库', 'image', '/assets'],
  ['chat', '团队对话', 'chat', '/chat'],
  ['members', '成员', 'users', '/members'],
  ['trash', '回收站', 'trash', '/trash'],
]

export function Layout({ children, active }) {
  const s = useStore()
  const me = useMe()
  const shell = useShell()
  const unresolved = s.comments.filter((c) => !c.resolved).length
  const trashed = s.canvases.filter((c) => c.trashed).length
  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="sb-brand"><Logo /></div>
        <button className="btn primary sb-new" onClick={shell.openNew}><Icon n="plus" size={16} />新建项目</button>
        <nav>
          {NAV.map(([id, label, icon, path]) => (
            <a key={id} href={'#' + path} className={active === id ? 'on' : ''}>
              <Icon n={icon} size={17} />{label}
              {id === 'trash' && trashed > 0 && <i className="dot-n">{trashed}</i>}
              {id === 'home' && unresolved > 0 && <i className="dot-n warm" title="未解决评论">{unresolved}</i>}
            </a>
          ))}
        </nav>
        <div className="sb-companion">
          <NonoMascot size={82} wave />
          <span aria-hidden="true">✦</span>
        </div>
        <div className="sb-foot">
          {s.connection !== 'online' && <p className="note" role="status">连接已断开，正在重连…</p>}
          <a className="sb-me" href="#/members"><Avatar id={me.id} size={30} /><span><b>{me.name}</b><small>{me.role || '成员'}</small></span></a>
        </div>
      </aside>
      <main className={'content content-' + active}>{children}</main>
    </div>
  )
}
