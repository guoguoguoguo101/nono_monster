import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useStore, useMe, memberOf, sendMessage, deleteMessage, toggleReaction } from '../lib/store.js'
import { Avatar, Icon, AssetThumb, pickFiles, useDropZone } from './ui.jsx'
import { saveFiles } from '../lib/files.js'
import { notifyError } from '../lib/api.js'
import { clock, dayLabel, fmtSize } from '../lib/util.js'

const EMOJI = ['👍', '❤️', '🔥']

function RichText({ text, members }) {
  const names = members.map((m) => m.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
  const re = new RegExp(`(@(?:${names})|https?://\\S+|#/c/[\\w-]+)`, 'g')
  return text.split(re).map((p, i) => {
    if (p?.startsWith('@')) return <span key={i} className="mention">{p}</span>
    if (p?.startsWith('http')) return <a key={i} href={p} target="_blank" rel="noreferrer">{p}</a>
    if (p?.startsWith('#/c/')) return <a key={i} href={p} className="canvas-link">🖼 打开项目</a>
    return p
  })
}

function Attach({ id }) {
  const s = useStore()
  const a = s.assets.find((x) => x.id === id)
  if (!a) return <span className="attach gone">文件已删除</span>
  if (a.trashed) return <button className="attach gone" onClick={()=>window.dispatchEvent(new CustomEvent('lotus:preview',{detail:{id}}))}>素材在回收站 · {a.name}</button>
  const open = () => window.dispatchEvent(new CustomEvent('lotus:preview', { detail: { id } }))
  return a.kind === 'image' ? (
    <button className="attach img" onClick={open}><AssetThumb a={a} /></button>
  ) : (
    <button className="attach file" onClick={open}><Icon n={a.kind === 'model' ? 'cube' : 'file'} size={18} /><span>{a.name}<small>{fmtSize(a.size)}</small></span></button>
  )
}

export default function ChatPanel({ channelId, title, compact }) {
  const s = useStore()
  const me = useMe()
  const [text, setText] = useState('')
  const [pending, setPending] = useState([])
  const [busy, setBusy] = useState(false)
  const [sending, setSending] = useState(false)
  const bottom = useRef()
  const msgs = useMemo(() => s.messages.filter((m) => m.channelId === channelId), [s.messages, channelId])
  useEffect(() => { bottom.current?.scrollIntoView({ block: 'end' }) }, [msgs.length, channelId])

  const attachFiles = async (files) => {
    if (!files.length) return
    setBusy(true)
    try {
      const metas = await saveFiles(files, { source: 'chat', canvasId: channelId.startsWith('c:') ? channelId.slice(2) : null })
      setPending((p) => [...p, ...metas.map((m) => m.id)])
    } catch (error) { notifyError(error) }
    finally { setBusy(false) }
  }
  const dz = useDropZone(attachFiles)
  const send = async () => {
    if (!text.trim() && !pending.length) return
    if (sending || busy) return
    setSending(true)
    const result = await sendMessage(channelId, text.trim(), pending)
    setSending(false)
    if (result) { setText(''); setPending([]) }
  }

  let lastDay = '', lastUser = '', lastTime = 0
  return (
    <div className={'chat' + (compact ? ' compact' : '')} {...dz.props}>
      {dz.over && <div className="drop-veil">松开即可发送文件</div>}
      <div className="chat-scroll">
        {msgs.length === 0 && <div className="chat-empty">{title ? `「${title}」的讨论区` : '还没有消息'}，说点什么吧 👋</div>}
        {msgs.map((m) => {
          const day = dayLabel(m.time)
          const showDay = day !== lastDay
          const cont = !showDay && lastUser === m.user && m.time - lastTime < 5 * 60000
          lastDay = day; lastUser = m.user; lastTime = m.time
          const u = memberOf(s, m.user)
          return (
            <React.Fragment key={m.id}>
              {showDay && <div className="day-sep"><span>{day}</span></div>}
              <div className={'msg' + (cont ? ' cont' : '')}>
                {cont ? <span className="gutter" /> : <Avatar id={m.user} size={32} />}
                <div className="msg-body">
                  {!cont && <div className="msg-head"><b style={{ color: u.color }}>{u.name}</b><em>{clock(m.time)}</em></div>}
                  {m.text && <p><RichText text={m.text} members={s.members} /></p>}
                  {m.attach?.length > 0 && <div className="attaches">{m.attach.map((a) => <Attach key={a} id={a} />)}</div>}
                  {Object.keys(m.reactions || {}).length > 0 && (
                    <div className="reacts">
                      {Object.entries(m.reactions).map(([e, us]) => <button key={e} className={us.includes(me.id) ? 'on' : ''} onClick={() => toggleReaction(m.id, e)}>{e} {us.length}</button>)}
                    </div>
                  )}
                </div>
                <div className="msg-tools">
                  {EMOJI.map((e) => <button key={e} onClick={() => toggleReaction(m.id, e)}>{e}</button>)}
                  {m.user === me.id && <button onClick={() => deleteMessage(m.id)} title="删除"><Icon n="trash" size={14} /></button>}
                </div>
              </div>
            </React.Fragment>
          )
        })}
        <div ref={bottom} />
      </div>
      <div className="chat-compose">
        {pending.length > 0 && (
          <div className="pending">
            {pending.map((id) => { const a = s.assets.find((x) => x.id === id); return a && <span key={id} className="pending-item"><AssetThumb a={a} /><button onClick={() => setPending(pending.filter((x) => x !== id))}>×</button></span> })}
          </div>
        )}
        <div className="compose-row">
          <button className="icon-btn" title="添加附件" onClick={async () => attachFiles(await pickFiles())}><Icon n="paperclip" /></button>
          <textarea disabled={sending} rows={1} value={text} placeholder={busy ? '上传中…' : compact ? '发消息，可粘贴 / 拖入文件' : 'Enter 发送，Shift+Enter 换行；可粘贴 / 拖入文件'}
            onPaste={(e) => { const f = [...e.clipboardData.files]; if (f.length) { e.preventDefault(); attachFiles(f) } }}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() } }} />
          <button disabled={sending || busy} className="btn primary sm" onClick={send}><Icon n="send" size={15} /></button>
        </div>
      </div>
    </div>
  )
}
