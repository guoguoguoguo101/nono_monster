import React, { createContext, useContext, useEffect, useRef, useState } from 'react'
import { useEditor, useValue } from 'tldraw'
import { useStore, addPin, updatePin, deletePin, replyPin, memberOf, useMe } from '../lib/store.js'
import { Avatar, Icon } from '../components/ui.jsx'
import { timeAgo } from '../lib/util.js'

export const CanvasCtx = createContext(null)

export function CommentComposer({ submit, label, button = '发送', autoFocus = false, onEscape }) {
  const [text, setText] = useState('')
  const ref = useRef()
  useEffect(() => { if (autoFocus) ref.current?.focus() }, [autoFocus])
  const [busy, setBusy] = useState(false)
  const send = async event => {
    event.preventDefault()
    if (!text.trim() || busy) return
    setBusy(true)
    try { if (await submit(text.trim())) setText('') }
    finally { setBusy(false) }
  }
  return <form className="pin-compose" onSubmit={send}>
    <textarea ref={ref} className="input" rows={2} maxLength={10000} readOnly={busy}
      aria-label={label} placeholder={label} value={text} onChange={event => setText(event.target.value)}
      onPaste={event => event.stopPropagation()} onCopy={event => event.stopPropagation()} onCut={event => event.stopPropagation()}
      onKeyDown={event => {
        event.stopPropagation()
        if (event.nativeEvent.isComposing) return
        if (event.key === 'Escape') onEscape?.()
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey || (autoFocus && !event.shiftKey))) send(event)
      }} />
    <button disabled={busy || !text.trim()} className="btn primary sm">{button}</button>
  </form>
}

function Thread({ pin, onClose }) {
  const s = useStore()
  const me = useMe()
  const close = () => {
    if (!pin.thread.length && pin.author === me.id) deletePin(pin.id)
    onClose()
  }
  return (
    <div className="pin-pop" onPointerDown={(e) => e.stopPropagation()} onWheel={(e) => e.stopPropagation()}>
      <div className="pin-pop-head">
        <b>{pin.thread.length ? '讨论' : '新评论'}</b>
        <span>
          {pin.thread.length > 0 && <button className="icon-btn sm" title={pin.resolved ? '重新打开' : '标记已解决'} onClick={() => updatePin(pin.id, { resolved: !pin.resolved })}><Icon n="check" size={15} /></button>}
          {pin.author === me.id && <button className="icon-btn sm" title="删除" onClick={() => { deletePin(pin.id); onClose() }}><Icon n="trash" size={15} /></button>}
          <button className="icon-btn sm" onClick={close}><Icon n="x" size={15} /></button>
        </span>
      </div>
      <div className="pin-thread">
        {pin.thread.map((r) => (
          <div key={r.id} className="pin-msg">
            <Avatar id={r.user} size={22} />
            <div><b>{memberOf(s, r.user).name}<em>{timeAgo(r.time)}</em></b><p>{r.text}</p></div>
          </div>
        ))}
      </div>
      {pin.resolved && <div className="resolved-tag">✓ 已解决</div>}
      <CommentComposer key={pin.id} label={pin.thread.length ? '回复…' : '写下你的想法…'} submit={text => replyPin(pin.id, text)} autoFocus onEscape={close} />
    </div>
  )
}

/** 渲染在画布上方：评论钉 + 评论模式点击层 */
export function PinsLayer() {
  const editor = useEditor()
  const { canvasId, commentMode, setCommentMode, openPin, setOpenPin } = useContext(CanvasCtx)
  const s = useStore()
  useValue('camera', () => editor.getCamera(), [editor])
  const all = s.comments.filter((c) => c.canvasId === canvasId && c.scope !== 'canvas')
  const pins = all.filter((c) => !c.resolved || c.id === openPin)

  const [placing, setPlacing] = useState(false)
  const place = async (e) => {
    if (placing) return
    setPlacing(true)
    const p = editor.screenToPage({ x: e.clientX, y: e.clientY })
    const id = await addPin(canvasId, p.x, p.y)
    setPlacing(false)
    if (id) { setOpenPin(id); setCommentMode(false) }
  }

  return (
    <div className="pins-layer">
      {commentMode && <div className="pin-catcher" onPointerDown={(e) => e.stopPropagation()} onClick={place} />}
      {pins.map((p) => {
        const v = editor.pageToViewport({ x: p.x, y: p.y })
        const open = openPin === p.id
        return (
          <div key={p.id} className={'pin' + (p.resolved ? ' resolved' : '') + (open ? ' open' : '')} style={{ left: v.x, top: v.y }}>
            <button className="pin-dot" style={{ '--c': memberOf(s, p.author).color }} onPointerDown={(e) => e.stopPropagation()} onClick={() => setOpenPin(open ? null : p.id)}>
              {all.indexOf(p) + 1}
            </button>
            {open && <Thread pin={p} onClose={() => setOpenPin(null)} />}
          </div>
        )
      })}
    </div>
  )
}
