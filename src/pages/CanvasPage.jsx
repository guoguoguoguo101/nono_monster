import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Tldraw, atom, createUserId, UserRecordType, defaultShapeUtils, Box } from 'tldraw'
import { useSync } from '@tldraw/sync'
import { useStore, createCanvas, updateCanvas, trashCanvas, memberOf, useMe, addCanvasComment, replyPin, updatePin } from '../lib/store.js'
import { Avatar, Icon, Logo, Empty, AssetThumb, pickFiles, toast } from '../components/ui.jsx'
import { useShell } from '../components/Shell.jsx'
import ChatPanel from '../components/Chat.jsx'
import CanvasThumb from '../components/CanvasThumb.jsx'
import { FileCardUtil } from '../canvas/FileCardShape.jsx'
import { PinsLayer, CanvasCtx, CommentComposer } from '../canvas/Pins.jsx'
import { makeAssetStore, registerHandlers, placeAsset, placeFiles } from '../canvas/helpers.js'
import { uploadThumbnail } from '../lib/files.js'
import { notifyError } from '../lib/api.js'
import { openCanvas, go } from '../lib/router.js'
import { download, timeAgo } from '../lib/util.js'
import ResizeHandle, { usePanelWidth } from '../components/ResizeHandle.jsx'
import { AssetImageShapeUtil } from '../canvas/AssetTrashState.jsx'
import { assetProjectIds } from '../../shared/asset-projects.js'
import { assetIdFromSource } from '../../shared/assets.js'
import { useRoute } from '../lib/router.js'
import { usePageDialogs } from '../components/PageDialogs.jsx'
import { CanvasStylePanel, canvasTextOptions } from '../canvas/TextSelectionColor.jsx'

const shapeUtils = [AssetImageShapeUtil, FileCardUtil]
const syncShapeUtils = [...defaultShapeUtils.filter(util=>util.type!=='image'), AssetImageShapeUtil, FileCardUtil]
const components = { InFrontOfTheCanvas: PinsLayer, StylePanel: CanvasStylePanel }

function AssetsTab({ onInsert, canvasId }) {
  const s = useStore()
  const shell = useShell()
  const [q, setQ] = useState('')
  const [scope, setScope] = useState('all')
  const list = s.assets.filter(a => !a.trashed && (scope === 'all' || assetProjectIds(a).includes(canvasId)) && (a.name + a.tags.join('')).toLowerCase().includes(q.toLowerCase()))
  return (
    <div className="side-assets">
      <div className="side-search">
        <input placeholder="搜索素材…" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="btn sm" onClick={async () => onInsert(await pickFiles())} title="上传并放到画布"><Icon n="upload" size={14} /></button>
      </div>
      <div className="side-asset-filter"><select aria-label="侧栏素材范围" value={scope} onChange={e => setScope(e.target.value)}><option value="all">全部素材</option><option value="current">当前项目</option></select><span>{list.length} 项</span></div>
      {list.length === 0 ? <Empty icon="image" title="没有素材" hint="上传，或直接把文件拖进画布" /> : (
        <div className="assets">
          {list.map((a) => (
            <div key={a.id} className="asset" draggable title={a.name + '\n点击预览，或拖到画布'}
              onDragStart={(e) => { e.dataTransfer.setData('application/x-lotus-asset', a.id); e.dataTransfer.effectAllowed = 'copy' }}
              >
              <button className="side-asset-preview" onClick={() => shell.preview(a.id, list.map((x) => x.id))} title={'预览 ' + a.name}><AssetThumb a={a} /><span className="asset-name">{a.name}</span></button>
              <button className="side-asset-insert" onClick={() => onInsert(null, a)} title={'放入画布 ' + a.name}><Icon n="plus" size={12} />放入画布</button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function CommentsTab({ canvasId, focusPin, openPin, canEdit }) {
  const s = useStore()
  const [showDone, setShowDone] = useState(false)
  const [expanded, setExpanded] = useState(null)
  const all = s.comments.filter((c) => c.canvasId === canvasId)
  const anchored = all.filter(comment => comment.scope !== 'canvas')
  const pins = all.filter((c) => showDone || !c.resolved)
  return (
    <div className="side-comment-panel" onCopy={event => event.stopPropagation()}>
      {canEdit && <div className="side-comment-new"><CommentComposer label="给整张画布留言…" button="发表评论" submit={text => addCanvasComment(canvasId, text)} /></div>}
      <div className="side-comments">
      <label className="switch"><input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} />显示已解决</label>
      {pins.length === 0 && <Empty icon="comment" title="没有待处理的评论" />}
      {pins.map((p) => {
        const last = p.thread[p.thread.length - 1]
        const m = memberOf(s, p.author)
        return (
          <article key={p.id} className={'pin-item' + (p.resolved ? ' done' : '') + (openPin === p.id ? ' active' : '')}>
            <span className="pin-no" style={{ background: m.color }}>{p.scope === 'canvas' ? <Icon n="comment" size={13} /> : anchored.indexOf(p) + 1}</span>
            <div className="side-comment-body">
              <b>{m.name}<em>{timeAgo(p.createdAt)}</em></b>
              {expanded === p.id ? p.thread.map(reply => <div key={reply.id}><small>{memberOf(s, reply.user).name}</small><p>{reply.text}</p></div>) : <p>{last?.text || '（空）'}</p>}
              <div className="side-comment-actions">
                <button className="btn sm" aria-expanded={expanded === p.id} onClick={() => setExpanded(expanded === p.id ? null : p.id)}>{expanded === p.id ? '收起' : `讨论（${p.thread.length}）`}</button>
                {p.scope !== 'canvas' && <button className="btn sm" onClick={() => focusPin(p)}>定位</button>}
                {canEdit && <button className="btn sm" onClick={() => updatePin(p.id, { resolved: !p.resolved })}>{p.resolved ? '重新打开' : '标记已解决'}</button>}
              </div>
              {expanded === p.id && canEdit && <CommentComposer label="回复评论…" submit={text => replyPin(p.id, text)} />}
            </div>
          </article>
        )
      })}
      </div>
    </div>
  )
}

export default function CanvasPage({ id }) {
  const s = useStore()
  const me = useMe()
  const dialogs = usePageDialogs(), route = useRoute()
  const canvas = s.canvases.find((c) => c.id === id)
  const canEdit = canvas && (me.accountRole === 'admin' || canvas.author === me.id || canvas.visibility !== 'private' || canvas.collaborators?.[me.id] === 'editor')
  const [editor, setEditor] = useState(null)
  const [tab, setTab] = useState('comments')
  const [panel, setPanel] = useState(true)
  const sideWidth = usePanelWidth('nono:canvas-side-width')
  const [commentMode, setCommentMode] = useState(false)
  const [openPin, setOpenPin] = useState(null)
  const [title, setTitle] = useState(canvas?.title || '')
  useEffect(() => { setTitle(canvas?.title || '') }, [canvas?.title])
  const [dropHint, setDropHint] = useState(false)

  const assetStore = useMemo(() => makeAssetStore(id), [id])
  const users = useMemo(() => ({ currentUser: atom('lotus-user', UserRecordType.create({ id: createUserId(me.id), name: me.name, color: me.color })) }), [me.id])
  useEffect(() => { users.currentUser.set(UserRecordType.create({ id: createUserId(me.id), name: me.name, color: me.color })) }, [users, me.name, me.color])
  const syncStore = useSync({ uri: `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/sync/${encodeURIComponent(id)}`, assets: assetStore, shapeUtils: syncShapeUtils, users })
  const online = syncStore.status === 'synced-remote' && syncStore.connectionStatus === 'online'
  useEffect(()=>{
    const fileId = new URLSearchParams(route.query).get('asset')
    if(!editor || !online || !fileId)return
    const records=editor.store.allRecords(), assets=new Set(records.filter(r=>r.typeName==='asset'&&assetIdFromSource(r.props?.src)===fileId).map(r=>r.id))
    const shape=records.find(r=>r.typeName==='shape'&&(assets.has(r.props?.assetId)||(r.type==='file-card'&&r.props.assetId===fileId)))
    if(shape){const page=editor.getAncestorPageId(shape);if(page)editor.setCurrentPage(page);editor.select(shape.id);editor.zoomToSelection({animation:{duration:200}})}
  },[editor,online,route.query])
  useEffect(() => {
    const warn = e => { if (!online) { e.preventDefault(); e.returnValue = '' } }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [online])

  const onMount = useCallback((ed) => {
    ed.fonts.requestFonts(Object.values(ed.getCurrentTheme().fonts).flatMap(font => font.faces || []))
    ed.user.updateUserPreferences({ colorScheme: 'light', locale: 'zh-cn', name: me.name, color: me.color })
    ed.updateInstanceState({ isGridMode: true })
    if (canEdit) registerHandlers(ed, id)
    let timer
    const snap = async () => {
      try {
        const ids = [...ed.getCurrentPageShapeIds()]
        if (ids.length) {
          const bounds = Box.Common(ids.map(shapeId => ed.getShapePageBounds(shapeId)).filter(Boolean))
          const scale = Math.min(0.3, 600 / Math.max(bounds?.w || 600, bounds?.h || 600))
          const { blob } = await ed.toImage(ids, { format: 'jpeg', background: true, scale, quality: 0.65, darkMode: false, padding: 24 })
          await uploadThumbnail(id, blob)
        }
      } catch (e) { console.warn('thumb failed', e) }
    }
    const off = canEdit ? ed.store.listen(() => { clearTimeout(timer); timer = setTimeout(snap, 15000) }, { source: 'user', scope: 'document' }) : () => {}
    ed.__cleanup = () => { off(); clearTimeout(timer) }
    setEditor(ed)
  }, [id, canEdit])

  useEffect(() => () => editor?.__cleanup?.(), [editor])
  useEffect(() => {
    const f = (e) => e.key === 'Escape' && setCommentMode(false)
    window.addEventListener('keydown', f)
    return () => window.removeEventListener('keydown', f)
  }, [])

  if (!canvas || canvas.trashed) {
    return <div className="notfound"><Empty icon="grid" title="找不到这个项目" hint="它可能已被删除或移到回收站"><a className="btn primary" href="#/">回到项目列表</a></Empty></div>
  }

  const insertFiles = async (files) => {
    if (!canEdit) return toast('当前画布为只读')
    if (files?.length && editor) {
      try { await placeFiles(editor, files, id); toast('已放入画布') }
      catch (error) { notifyError(error) }
    }
  }
  const insertAsset = (files, a) => {
    if (!canEdit) return toast('当前画布为只读')
    if (a && editor) { const c = editor.getViewportPageBounds().center; editor.select(placeAsset(editor, a, { x: c.x - 120, y: c.y - 80 })); return }
    insertFiles(files)
  }
  const exportPng = async () => {
    const ids = [...editor.getCurrentPageShapeIds()]
    if (!ids.length) return toast('画布是空的')
    const { blob } = await editor.toImage(ids, { format: 'png', background: true, scale: 2, darkMode: false, padding: 40 })
    download(blob, canvas.title + '.png')
  }
  const focusPin = (p) => { editor?.centerOnPoint({ x: p.x, y: p.y }, { animation: { duration: 300 } }); setOpenPin(p.id) }

  const onDragOver = (e) => {
    if (!canEdit) return
    if (e.dataTransfer.types.includes('application/x-lotus-asset')) { e.preventDefault(); e.stopPropagation(); setDropHint(true) }
    else if (e.dataTransfer.types.includes('Files')) setDropHint(true)
  }
  const onDrop = (e) => {
    if (!canEdit) return
    setDropHint(false)
    const aid = e.dataTransfer.getData('application/x-lotus-asset')
    if (!aid || !editor) return
    e.preventDefault(); e.stopPropagation()
    const a = s.assets.find((x) => x.id === aid)
    if (a) editor.select(placeAsset(editor, a, editor.screenToPage({ x: e.clientX, y: e.clientY })))
  }

  const openCount = s.comments.filter((c) => c.canvasId === id && !c.resolved).length
  const chatCount = s.messages.filter((m) => m.channelId === 'c:' + id).length

  return (
    <CanvasCtx.Provider value={{ canvasId: id, commentMode, setCommentMode, openPin, setOpenPin }}>
      <div className="studio">
        <header className="studio-top">
          <div className="left">
            <a className="icon-btn" href="#/" title="返回项目列表"><Icon n="back" /></a>
            <Logo small />
            <input className="title-input" readOnly={!canEdit} value={title} onChange={(e) => setTitle(e.target.value)}
              onBlur={() => { const t = title.trim(); if (t && t !== canvas.title) updateCanvas(id, { title: t }, true); else setTitle(canvas.title) }}
              onKeyDown={(e) => e.key === 'Enter' && e.target.blur()} />
            <button disabled={!canEdit} className={'icon-btn' + (canvas.starred ? ' star-on' : '')} title="收藏" onClick={() => updateCanvas(id, { starred: !canvas.starred })}><Icon n="star" size={16} /></button>
            {!canEdit && <span className="saved">只读访问</span>}
            <span className={'saved' + (online ? '' : ' saving')}>{online ? '● 同步已连接' : '○ 同步未连接'}</span>
          </div>
          <div className="right">
            <button disabled={!canEdit} className={'btn tool' + (commentMode ? ' active' : '')} onClick={() => { setCommentMode(!commentMode); setOpenPin(null) }}><Icon n="comment" size={16} />评论{openCount > 0 && <i>{openCount}</i>}</button>
            <button disabled={!canEdit || !editor} className="btn tool" onClick={async () => insertFiles(await pickFiles())}><Icon n="upload" size={16} />上传</button>
            <button className="btn tool" onClick={exportPng}><Icon n="download" size={16} />导出</button>
            <button className="btn tool" disabled={!editor} onClick={() => editor?.zoomToFit({ animation: { duration: 200 } })}>查看全图</button>
            <button className="btn tool" onClick={() => { navigator.clipboard.writeText(location.href); toast('链接已复制') }}><Icon n="link" size={16} />分享</button>
            <a className="avatars" href="#/members" title="成员管理">{s.members.map((m) => <Avatar key={m.id} id={m.id} size={26} ring={m.id === s.meId ? 'var(--accent)' : undefined} />)}</a>
            <button className={'icon-btn' + (panel ? ' on' : '')} onClick={() => setPanel(!panel)} title="侧栏"><Icon n="panel" size={17} /></button>
          </div>
        </header>

        <div className="studio-body">
          <nav className="rail">
            {s.canvases.filter((c) => !c.trashed).map((c) => (
              <button key={c.id} className={'rail-item' + (c.id === id ? ' on' : '')} onClick={() => openCanvas(c.id)} title={c.title}><CanvasThumb canvas={c} /></button>
            ))}
            <button className="rail-item add" onClick={async () => { const next = await createCanvas(); if (next) openCanvas(next) }} title="新建项目"><Icon n="plus" size={18} /></button>
            <span className="rail-sp" />
            <button className="rail-item add" onClick={async () => { if (await dialogs.confirm({title:`把「${canvas.title}」移到回收站？`,description:'项目可在回收站恢复，素材文件不会删除。',confirmText:'移到回收站',danger:true}) && await trashCanvas(id)) go('/') }} title="删除此项目"><Icon n="trash" size={17} /></button>
          </nav>

          <main className={'board' + (commentMode ? ' commenting' : '')} onDragOverCapture={onDragOver} onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget) && setDropHint(false)} onDropCapture={onDrop}>
            <Tldraw key={id} licenseKey={s.tldrawLicenseKey || undefined} store={syncStore} shapeUtils={shapeUtils} components={components} options={canvasTextOptions} onMount={onMount} />
            {!online && <div className="sync-warning" role="status">{syncStore.status === 'error' ? '画布连接失败，请返回项目列表后重试。' : '正在连接画布；未连接期间的修改尚未同步，请勿刷新或关闭页面。'}</div>}
            {commentMode && <div className="mode-banner">评论模式：点击画布任意位置留言 · Esc 退出</div>}
            {dropHint && <div className="drop-veil">松开，放入画布</div>}
          </main>

          {panel && (
            <aside className="side" style={{ width: sideWidth.width }}>
              <ResizeHandle panel={sideWidth} />
              <div className="tabs">
                <button className={tab === 'comments' ? 'on' : ''} onClick={() => setTab('comments')}>评论{openCount > 0 && <i>{openCount}</i>}</button>
                <button className={tab === 'chat' ? 'on' : ''} onClick={() => setTab('chat')}>讨论{chatCount > 0 && <i>{chatCount}</i>}</button>
                <button className={tab === 'assets' ? 'on' : ''} onClick={() => setTab('assets')}>素材</button>
              </div>
              {tab === 'comments' && <CommentsTab canvasId={id} focusPin={focusPin} openPin={openPin} canEdit={canEdit} />}
              {tab === 'chat' && <ChatPanel key={id} channelId={'c:' + id} title={canvas.title} compact />}
              {tab === 'assets' && <AssetsTab canvasId={id} onInsert={insertAsset} />}
            </aside>
          )}
        </div>
      </div>
    </CanvasCtx.Provider>
  )
}
