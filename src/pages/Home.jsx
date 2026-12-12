import React, { useMemo, useState } from 'react'
import { Layout, useShell } from '../components/Shell.jsx'
import CanvasThumb from '../components/CanvasThumb.jsx'
import { Icon, Avatar, Menu, Empty, toast, NonoMascot } from '../components/ui.jsx'
import MonsterScene from '../components/MonsterScene.jsx'
import { useStore, memberOf, updateCanvas, trashCanvas } from '../lib/store.js'
import { openCanvas, go } from '../lib/router.js'
import { timeAgo, fmtSize } from '../lib/util.js'
import { usePageDialogs } from '../components/PageDialogs.jsx'

const SORTS = { updated: '最近更新', created: '最近创建', name: '名称' }

function Card({ c }) {
  const s = useStore()
  const dialogs = usePageDialogs()
  const pins = s.comments.filter((x) => x.canvasId === c.id && !x.resolved).length
  const rename = async () => { const t = await dialogs.prompt({title:'重命名项目',defaultValue:c.title,confirmText:'保存'}); if(typeof t==='string'&&t.trim())updateCanvas(c.id,{title:t.trim()},true) }
  const editDesc = async () => { const t = await dialogs.prompt({title:'项目描述',defaultValue:c.desc||'',confirmText:'保存'});if(typeof t==='string')updateCanvas(c.id,{desc:t.trim()}) }
  return (
    <article className="card" onClick={() => openCanvas(c.id)}>
      <CanvasThumb canvas={c}>
        <button className={'star' + (c.starred ? ' on' : '')} title="收藏" onClick={(e) => { e.stopPropagation(); updateCanvas(c.id, { starred: !c.starred }) }}><Icon n="star" size={15} /></button>
      </CanvasThumb>
      <div className="meta">
        <div className="meta-top">
          <h3>{c.title}</h3>
          <Menu trigger={<button className="icon-btn sm"><Icon n="more" size={16} /></button>} items={[
            { label: '重命名', icon: 'edit', onClick: rename },
            { label: '修改描述', icon: 'edit', onClick: editDesc },
            { label: '复制链接', icon: 'link', onClick: () => { navigator.clipboard.writeText(location.origin + '/#/c/' + c.id); toast('链接已复制') } },
            '-',
            { label: '移到回收站', icon: 'trash', danger: true, onClick: () => trashCanvas(c.id) },
          ]} />
        </div>
        {c.desc && <p className="desc">{c.desc}</p>}
        <div className="meta-foot">
          <span><Avatar id={c.author} size={18} /> {memberOf(s, c.author).name} · {timeAgo(c.updatedAt)}</span>
          {pins > 0 && <span className="pill warm"><Icon n="comment" size={12} />{pins}</span>}
        </div>
      </div>
    </article>
  )
}

export default function Home() {
  const s = useStore()
  const shell = useShell()
  const [q, setQ] = useState('')
  const [fav, setFav] = useState(false)
  const [sort, setSort] = useState('updated')

  const list = useMemo(() => {
    let l = s.canvases.filter((c) => !c.trashed)
    if (fav) l = l.filter((c) => c.starred)
    if (q.trim()) l = l.filter((c) => ((c.title || '') + (c.desc || '')).toLowerCase().includes(q.trim().toLowerCase()))
    const cmp = { updated: (a, b) => b.updatedAt - a.updatedAt, created: (a, b) => b.createdAt - a.createdAt, name: (a, b) => a.title.localeCompare(b.title, 'zh') }[sort]
    return [...l].sort(cmp)
  }, [s.canvases, q, fav, sort])

  const open = s.comments.filter((c) => !c.resolved)
  const activeAssets = s.assets.filter(a=>!a.trashed)
  const totalSize = activeAssets.reduce((a, x) => a + x.size, 0)

  return (
    <Layout active="home">
      <div className="page">
        <header className="page-head slim">
          <h1 className="h2">项目</h1>
          <div className="head-actions">
            <button className="btn" onClick={() => go('/assets?upload')}><Icon n="upload" size={16} />上传素材</button>
            <button className="btn primary" onClick={shell.openNew}><Icon n="plus" size={16} />新建项目</button>
          </div>
        </header>

        <section className="monster-welcome monster-banner" aria-label="Nono Monster">
          <div className="welcome-copy">
            <span className="studio-sticker"><span aria-hidden="true">✳</span> Nono Monster</span>
          </div>
          <MonsterScene />
        </section>

        <div className="stats">
          <div><b>{s.canvases.filter((c) => !c.trashed).length}</b><span>项目</span></div>
          <div><b>{activeAssets.length}</b><span>素材 · {fmtSize(totalSize)}</span></div>
          <div><b>{open.length}</b><span>待解决评论</span></div>
          <div><b>{s.members.length}</b><span>团队成员</span></div>
        </div>

        <div className="toolbar">
          <div className="chips">
            <span className={'chip' + (!fav ? ' on' : '')} onClick={() => setFav(false)}>全部</span>
            <span className={'chip' + (fav ? ' on' : '')} onClick={() => setFav(true)}>★ 收藏</span>
          </div>
          <div className="tool-right">
            <div className="input-ico"><Icon n="search" size={15} /><input placeholder="搜索项目…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
            <select className="select" value={sort} onChange={(e) => setSort(e.target.value)}>
              {Object.entries(SORTS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </div>
        </div>

        <div className="grid">
          {list.map((c) => <Card key={c.id} c={c} />)}
          <button className="card new" type="button" onClick={shell.openNew}>
            <div className="new-monster" aria-hidden="true"><NonoMascot size={82} /><i>＋</i></div>
            <strong>新建项目</strong><small>创建画布，添加项目资料</small>
          </button>
        </div>
        {!list.length && <Empty icon="search" title="没有符合条件的项目" />}
      </div>
    </Layout>
  )
}
