import React, { useEffect, useMemo, useState } from 'react'
import { Layout, useShell } from '../components/Shell.jsx'
import { Icon, AssetThumb, Empty, useDropZone, pickFiles, toast } from '../components/ui.jsx'
import { useStore, memberOf, updateAsset } from '../lib/store.js'
import ProjectOptions from '../components/ProjectOptions.jsx'
import { saveFiles, downloadFile } from '../lib/files.js'
import { notifyError } from '../lib/api.js'
import { KINDS, fmtSize } from '../lib/util.js'
import { parseHash } from '../lib/router.js'
import { prepareModelViewer } from '../lib/model-renderer.js'
import { useAssetTrash } from '../lib/asset-actions.js'
import { usePageDialogs } from '../components/PageDialogs.jsx'
import ProjectTagsEditor, { ProjectTagLinks } from '../components/ProjectTags.jsx'
import { assetProjectIds } from '../../shared/asset-projects.js'
const PAGE_SIZE = 48, MAX_SELECTION = 100

export default function Assets() {
  const s = useStore()
  const shell = useShell()
  const dialogs = usePageDialogs(), trash = useAssetTrash()
  const [projectEditor, setProjectEditor] = useState(false)
  const activeAssets = useMemo(() => s.assets.filter(a => !a.trashed), [s.assets])
  const [q, setQ] = useState('')
  const [kind, setKind] = useState('all')
  const [tag, setTag] = useState(null)
  const [sort, setSort] = useState('new')
  const [only, setOnly] = useState(false)
  const [sel, setSel] = useState([])
  const [batchMode, setBatchMode] = useState(false), [deleting, setDeleting] = useState(false), [page, setPage] = useState(1)
  const [busy, setBusy] = useState(0)
  const [size, setSize] = useState(200)
  const [project, setProject] = useState('all')
  const projects = useMemo(() => new Map(s.canvases.map(c => [c.id, c])), [s.canvases])
  const currentProject = projects.get(project)
  const projectCounts = useMemo(() => {
    const counts = new Map([['all', activeAssets.length], ['none', 0]])
    for (const a of activeAssets) { const keys = assetProjectIds(a).filter(id => projects.has(id)); for (const key of keys.length ? keys : ['none']) counts.set(key, (counts.get(key) || 0) + 1) }
    return counts
  }, [activeAssets, projects])
  const projectAssets = useMemo(() => activeAssets.filter(a => project === 'all' || (project === 'none' ? !assetProjectIds(a).some(id => projects.has(id)) : assetProjectIds(a).includes(project))), [activeAssets, project, projects])

  const upload = async (files) => {
    if (!files.length) return
    if (currentProject?.trashed) return notifyError(new Error('项目已在回收站，请先恢复项目或选择其他项目'))
    setBusy((b) => b + files.length)
    try { const saved = await saveFiles(files, { source: 'library', canvasId: currentProject?.id || null }); if (saved.length) toast(`已上传 ${saved.length} 个文件`) }
    catch (error) { notifyError(error) }
    finally { setBusy((b) => b - files.length) }
  }
  const dz = useDropZone(upload)

  useEffect(() => {
    if (parseHash().query.includes('upload')) {
      history.replaceState(null, '', '#/assets')
      pickFiles().then(upload)
    }
  }, [])

  useEffect(() => {
    const f = (e) => {
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return
      const fs = [...(e.clipboardData?.files || [])]
      if (fs.length) { e.preventDefault(); upload(fs) }
    }
    window.addEventListener('paste', f)
    return () => window.removeEventListener('paste', f)
  }, [project, projects])

  useEffect(() => { setSel([]); setPage(1) }, [project, kind, tag, only, q])
  useEffect(() => { if (!['all', 'none'].includes(project) && !projects.has(project)) setProject('all') }, [project, projects])

  const allTags = useMemo(() => [...new Set(projectAssets.flatMap((a) => a.tags))], [projectAssets])
  const counts = useMemo(() => {
    const c = { all: projectAssets.length }
    projectAssets.forEach((a) => (c[a.kind] = (c[a.kind] || 0) + 1))
    return c
  }, [projectAssets])

  const list = useMemo(() => {
    let l = projectAssets
    if (kind !== 'all') l = l.filter((a) => a.kind === kind)
    if (tag) l = l.filter((a) => a.tags.includes(tag))
    if (only) l = l.filter((a) => a.starred)
    if (q.trim()) l = l.filter((a) => [a.name, ...a.tags, ...assetProjectIds(a).map(id => projects.get(id)?.title || '')].join(' ').toLowerCase().includes(q.trim().toLowerCase()))
    const cmp = { new: (a, b) => b.createdAt - a.createdAt, old: (a, b) => a.createdAt - b.createdAt, name: (a, b) => a.name.localeCompare(b.name, 'zh'), size: (a, b) => b.size - a.size }[sort]
    return [...l].sort(cmp)
  }, [projectAssets, projects, kind, tag, q, sort, only])
  useEffect(() => { setSel(ids => ids.filter(id => list.some(a => a.id === id))) }, [list])
  const pageCount = Math.max(1, Math.ceil(list.length / PAGE_SIZE))
  useEffect(() => { setPage(n => Math.min(n, pageCount)) }, [pageCount])
  const pageAssets = list.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
  const me = s.members.find(m => m.id === s.meId)
  const canDeleteSelected = sel.every(id => { const a = s.assets.find(a => a.id === id); return a && (a.uploader === s.meId || me?.accountRole === 'admin') })

  const toggle = id => {
    if (!sel.includes(id) && sel.length >= MAX_SELECTION) return toast('每批最多选择 100 项')
    setBatchMode(true); setSel(x => x.includes(id) ? x.filter(i => i !== id) : [...x, id])
  }
  const selectPage = () => {
    const ids = pageAssets.map(a => a.id)
    setSel(current => ids.every(id => current.includes(id)) ? current.filter(id => !ids.includes(id)) : [...new Set([...current, ...ids])].slice(0, MAX_SELECTION))
  }
  const deleteSelected = async () => {
    const ids = [...sel]
    if (!ids.length || deleting || !canDeleteSelected) return
    setDeleting(true)
    try { if (await trash.moveToTrash(ids)) { setSel([]); toast(`已将 ${ids.length} 项移到回收站`) } }
    finally { setDeleting(false) }
  }
  const bulkTag = async () => {
    const value = await dialogs.prompt({ title: '批量添加标签', label: '标签名称', description: '可用逗号分隔多个标签。', confirmText: '添加标签' })
    const tags = typeof value === 'string' ? value.split(/[,，]/).map(v => v.trim()).filter(Boolean) : []
    if (tags.length) { for (const id of sel) { const a = s.assets.find(x => x.id === id); if (a) await updateAsset(id, { tags: [...new Set([...a.tags, ...tags])] }) } toast('已添加标签') }
  }
  const bulkDl = () => { for (const id of sel) downloadFile(id) }

  return (
    <Layout active="assets">
      <div className="page" {...dz.props}>
        {dz.over && <div className="drop-veil big">松开即可上传到素材库</div>}
        <header className="page-head slim">
          <h1 className="h2">素材库</h1>
          <div className="head-actions"><button className="btn" aria-pressed={batchMode} onClick={() => { setBatchMode(!batchMode); setSel([]) }}>{batchMode ? '退出批量管理' : '批量管理'}</button><button className="btn primary" disabled={!!currentProject?.trashed} onClick={async () => upload(await pickFiles())}><Icon n="upload" size={16} />上传文件</button></div>
        </header>

        <div className="toolbar">
          <div className="chips">
            {[['all', '全部'], ...Object.entries(KINDS).map(([k, v]) => [k, v.label])].map(([k, label]) => (
              <span key={k} className={'chip' + (kind === k ? ' on' : '')} onClick={() => setKind(k)}>{label}{counts[k] ? <em>{counts[k]}</em> : null}</span>
            ))}
            <span className={'chip' + (only ? ' on' : '')} onClick={() => setOnly(!only)}>★ 收藏</span>
          </div>
          <div className="tool-right">
            <div className="input-ico"><Icon n="search" size={15} /><input placeholder="搜索文件名、标签、项目…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
            <select className="select" value={sort} onChange={(e) => setSort(e.target.value)}>
              <option value="new">最新上传</option><option value="old">最早上传</option><option value="name">名称</option><option value="size">大小</option>
            </select>
            <input type="range" min="140" max="320" value={size} onChange={(e) => setSize(+e.target.value)} className="range" title="缩略图大小" />
          </div>
        </div>

        <div className="project-filterbar">
          <label htmlFor="asset-project-filter"><Icon n="grid" size={15} />所属项目</label>
          <select id="asset-project-filter" className="select" value={project} onChange={e => { setProject(e.target.value); setTag(null) }}>
            <option value="all">全部项目 ({projectCounts.get('all')})</option>
            <option value="none">未分配项目 ({projectCounts.get('none')})</option>
            <ProjectOptions includeTrashed counts={projectCounts} />
          </select>
          <span>{currentProject?.trashed ? '项目已在回收站，恢复后可继续上传。' : currentProject ? '上传的文件会自动归入当前项目。' : '选择项目后上传，文件会自动归入该项目。'}</span>
          <small>{list.length} 个素材</small>
        </div>

        {allTags.length > 0 && (
          <div className="tagbar"><Icon n="tag" size={14} />{allTags.map((t) => <span key={t} className={'tagchip' + (tag === t ? ' on' : '')} onClick={() => setTag(tag === t ? null : t)}>{t}</span>)}</div>
        )}

        {batchMode && <div className="asset-selection-bar">
          <button className="btn sm" disabled={deleting || !pageAssets.length} onClick={selectPage}>全选 / 取消本页</button>
          <button className="btn sm" disabled={deleting || !list.length || list.length > MAX_SELECTION} title="每批最多选择 100 项" onClick={() => setSel(list.map(a => a.id))}>全选筛选结果</button>
          <span>已选 {sel.length} 项 · 每批最多 100 项{list.length > MAX_SELECTION ? '，可筛选或分批处理' : ''}</span>
        </div>}
        {sel.length > 0 && (
          <div className="bulkbar">
            <b>已选 {sel.length} 项</b>
            <button className="btn sm" onClick={() => setProjectEditor(true)}>关联多个项目</button>
            <button className="btn sm" onClick={bulkTag}><Icon n="tag" size={14} />加标签</button>
            <button className="btn sm" onClick={bulkDl}><Icon n="download" size={14} />下载</button>
            <button className="btn sm danger" disabled={deleting || !canDeleteSelected} title={canDeleteSelected ? '移到回收站，可恢复' : '仅上传者或管理员可以操作所选素材'} onClick={deleteSelected}><Icon n="trash" size={14} />{deleting ? '处理中…' : `移到回收站（${sel.length}）`}</button>
            <button className="btn sm" onClick={() => setSel([])}>取消选择</button>
          </div>
        )}

        {activeAssets.length === 0 && busy === 0 ? (
          <Empty icon="upload" title="素材库还是空的" hint="把图片、PDF、.glb 模型拖到这里，或点击上传">
            <button className="btn primary" onClick={async () => upload(await pickFiles())}>上传第一个文件</button>
          </Empty>
        ) : (
          <div className={'assets-grid' + (batchMode ? ' batch-mode' : '')} style={{ '--size': size + 'px' }}>
            {Array.from({ length: busy }).map((_, i) => <div key={'b' + i} className="acard"><div className="athumb shimmer" /></div>)}
            {pageAssets.map((a) => (
              <div key={a.id} className={'acard' + (sel.includes(a.id) ? ' sel' : '')} draggable
                onPointerEnter={() => { if (a.kind === 'model') prepareModelViewer().catch(() => {}) }}
                onDragStart={(e) => { e.dataTransfer.setData('application/x-lotus-asset', a.id); e.dataTransfer.effectAllowed = 'copy' }}
                onClick={() => shell.preview(a.id, list.map((x) => x.id))}>
                <AssetThumb a={a} />
                <button role="checkbox" aria-checked={sel.includes(a.id)} disabled={deleting} aria-label={'选择素材 ' + a.name} className={'check' + (sel.includes(a.id) ? ' on' : '')} onClick={(e) => { e.stopPropagation(); toggle(a.id) }}><Icon n="check" size={13} stroke={3} /></button>
                <button className={'fav' + (a.starred ? ' on' : '')} onClick={(e) => { e.stopPropagation(); updateAsset(a.id, { starred: !a.starred }) }}><Icon n="star" size={14} /></button>
                <div className="ainfo">
                  <b title={a.name}>{a.name}</b>
                  <span>{KINDS[a.kind].label} · {fmtSize(a.size)} · {memberOf(s, a.uploader).name}</span>
                  <ProjectTagLinks asset={a} />
                  {!assetProjectIds(a).length && <small>未关联项目</small>}
                  {a.tags.length > 0 && <div className="mini-tags">{a.tags.slice(0, 3).map((t) => <i key={t}>{t}</i>)}</div>}
                </div>
              </div>
            ))}
          </div>
        )}
        {list.length > PAGE_SIZE && <nav className="asset-pagination" aria-label="素材分页"><button className="btn sm" disabled={page <= 1} onClick={() => setPage(n => n - 1)}>上一页</button><span>第 {page} / {pageCount} 页 · 共 {list.length} 项</span><button className="btn sm" disabled={page >= pageCount} onClick={() => setPage(n => n + 1)}>下一页</button></nav>}
        {activeAssets.length > 0 && list.length === 0 && busy === 0 && <Empty icon="search" title={project !== 'all' && !projectAssets.length ? '当前项目还没有素材' : '没有符合条件的素材'} hint={project !== 'all' && !projectAssets.length ? '可上传文件，或在全部项目中选择素材后批量关联项目。' : undefined} />}
      </div>
      {projectEditor && <ProjectTagsEditor ids={sel} selectedIds={sel.length === 1 ? assetProjectIds(s.assets.find(a => a.id === sel[0])) : []} onClose={() => setProjectEditor(false)} />}
    </Layout>
  )
}
