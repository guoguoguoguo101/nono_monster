import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useStore, memberOf } from '../lib/store.js'
import { assetThumbnailUrl, useThumbnailStatus } from '../lib/files.js'
import { KINDS, grad, hueOf } from '../lib/util.js'

const P = {
  home: 'M3 11l9-8 9 8v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z',
  image: 'M4 4h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z M8.5 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z M21 16l-5-5-8 8',
  chat: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z',
  comment: 'M21 11.5a8.4 8.4 0 0 1-12.5 7.3L3 20l1.3-4.8A8.5 8.5 0 1 1 21 11.5z',
  trash: 'M3 6h18 M8 6V4h8v2 M6 6l1 14h10l1-14 M10 11v5 M14 11v5',
  settings: 'M4 6h10 M18 6h2 M4 12h4 M12 12h8 M4 18h12 M20 18h0 M16 4v4 M10 10v4 M18 16v4',
  plus: 'M12 5v14 M5 12h14',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z M21 21l-4.3-4.3',
  star: 'M12 3l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.8 6.2 20.9l1.1-6.5L2.6 9.8l6.5-.9z',
  upload: 'M12 16V4 M7 9l5-5 5 5 M4 20h16',
  file: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z M14 3v5h5',
  cube: 'M12 2l9 5v10l-9 5-9-5V7z M12 12l9-5 M12 12L3 7 M12 12v10',
  download: 'M12 4v12 M7 11l5 5 5-5 M4 20h16',
  x: 'M6 6l12 12 M18 6L6 18',
  more: 'M5 12h.01 M12 12h.01 M19 12h.01',
  send: 'M22 2L11 13 M22 2l-7 20-4-9-9-4z',
  link: 'M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1 M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1',
  back: 'M15 18l-6-6 6-6',
  next: 'M9 18l6-6-6-6',
  grid: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  panel: 'M3 4h18v16H3z M15 4v16',
  check: 'M5 13l4 4L19 7',
  copy: 'M9 9h11v11H9z M5 15V5a1 1 0 0 1 1-1h10',
  tag: 'M20 12l-8 8-9-9V3h8z M7.5 7.5h.01',
  paperclip: 'M21 11l-9 9a5 5 0 0 1-7-7l9-9a3.5 3.5 0 0 1 5 5l-9 9a2 2 0 0 1-3-3l8-8',
  edit: 'M12 20h9 M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z',
  restore: 'M3 12a9 9 0 1 0 3-6.7L3 8 M3 3v5h5',
  pin: 'M12 22s7-6.5 7-12a7 7 0 1 0-14 0c0 5.5 7 12 7 12z M12 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  hash: 'M5 9h14 M5 15h14 M10 3L8 21 M16 3l-2 18',
  sparkle: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z',
  zoomIn: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z M21 21l-4.3-4.3 M11 8v6 M8 11h6',
  users: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M22 21v-2a4 4 0 0 0-3-3.9 M16 3.1a4 4 0 0 1 0 7.8',
}

export function Icon({ n, size = 18, stroke = 1.8, ...rest }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={n === 'more' ? 3 : stroke} strokeLinecap="round" strokeLinejoin="round" {...rest}>
      <path d={P[n]} />
    </svg>
  )
}

export function Avatar({ id, size = 28, ring }) {
  const s = useStore()
  const m = memberOf(s, id)
  return (
    <span className="avatar" title={m.name} style={{ width: size, height: size, background: m.color, fontSize: size * 0.42, boxShadow: ring ? `0 0 0 2px ${ring}` : undefined }}>
      {m.name.slice(-1)}
    </span>
  )
}

export function NonoMascot({ size = 32, wave = false, lively = false, className = '' }) {
  return (
    <svg width={size} height={size} viewBox="0 0 120 116" fill="none" xmlns="http://www.w3.org/2000/svg" className={'nono-mascot ' + (lively ? 'lively ' : '') + className} aria-hidden="true">
      <ellipse className="nm-shadow" cx="60" cy="108" rx="34" ry="6" fill="#1652f0" fillOpacity=".15" />
      {wave && (
        <g className="nm-spark" stroke="#1652f0" strokeWidth="4" strokeLinecap="round">
          <path d="M98 20L101 12" />
          <path d="M106 28L113 23" />
          <path d="M108 38L116 37" />
        </g>
      )}
      <g className="nm-body">
        <path className="nm-arm-l" d="M22 65C13 61 9 52 12 45C15 39 22 42 25 48" stroke="#1652f0" strokeWidth="13" strokeLinecap="round" />
        <path className="nm-arm-r" d="M98 65C107 61 111 52 108 45C105 39 98 42 95 48" stroke="#1652f0" strokeWidth="13" strokeLinecap="round" />
        <rect x="33" y="84" width="16" height="20" rx="7" fill="#1652f0" />
        <rect x="71" y="84" width="16" height="20" rx="7" fill="#1652f0" />
        <path d="M28 38L23 16C22 13 26 11 28 13L46 28Z" fill="#1652f0" />
        <path d="M92 38L97 16C98 13 94 11 92 13L74 28Z" fill="#1652f0" />
        <rect x="23" y="24" width="74" height="68" rx="31" fill="#1652f0" />
        <g className="nm-eyes">
          <ellipse cx="46" cy="54" rx="11.5" ry="14" fill="#fff" />
          <ellipse cx="75" cy="54" rx="11.5" ry="14" fill="#fff" />
          <g className="nm-pupils">
            <ellipse cx="48" cy="55" rx="5.2" ry="7.2" fill="#0f1c3f" />
            <ellipse cx="73" cy="55" rx="5.2" ry="7.2" fill="#0f1c3f" />
          </g>
        </g>
        <path d="M51 73C55 78 65 78 69 73" stroke="#fff" strokeWidth="4.2" strokeLinecap="round" />
      </g>
    </svg>
  )
}

export function Logo({ small }) {
  return (
    <div className="logo">
      <NonoMascot size={28} />
      {!small && <span>Nono Monster</span>}
    </div>
  )
}

export function Modal({ onClose, children, width = 520, className = '' }) {
  useEffect(() => {
    const f = e => { if (e.key === 'Escape' && (!document.querySelector('[data-page-dialog]') || ['page-dialog','project-tags-dialog'].includes(className))) onClose() }
    window.addEventListener('keydown', f)
    return () => window.removeEventListener('keydown', f)
  }, [onClose])
  return createPortal(
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={'modal ' + className} style={{ width }}>{children}</div>
    </div>,
    document.body,
  )
}

// 点外部关闭的小菜单
export function Menu({ items, trigger, align = 'right' }) {
  const [open, setOpen] = useState(false)
  const ref = useRef()
  useEffect(() => {
    if (!open) return
    const f = (e) => !ref.current?.contains(e.target) && setOpen(false)
    window.addEventListener('mousedown', f)
    return () => window.removeEventListener('mousedown', f)
  }, [open])
  return (
    <span className="menu-wrap" ref={ref} onClick={(e) => e.stopPropagation()}>
      <span onClick={() => setOpen(!open)}>{trigger}</span>
      {open && (
        <div className={'menu ' + align}>
          {items.filter(Boolean).map((it, i) =>
            it === '-' ? <hr key={i} /> : (
              <button key={i} className={it.danger ? 'danger' : ''} onClick={() => { setOpen(false); it.onClick() }}>
                {it.icon && <Icon n={it.icon} size={15} />}{it.label}
              </button>
            ))}
        </div>
      )}
    </span>
  )
}

export function toast(text) { window.dispatchEvent(new CustomEvent('lotus:toast', { detail: text })) }
export function Toasts() {
  const [list, setList] = useState([])
  useEffect(() => {
    const f = (e) => {
      const id = Math.random()
      setList((l) => [...l, { id, text: e.detail }])
      setTimeout(() => setList((l) => l.filter((x) => x.id !== id)), 2400)
    }
    window.addEventListener('lotus:toast', f)
    return () => window.removeEventListener('lotus:toast', f)
  }, [])
  return <div className="toasts">{list.map((t) => <div key={t.id} className="toast">{t.text}</div>)}</div>
}

export const Empty = ({ title, hint, children }) => (
  <div className="empty">
    <div className="empty-monster"><span className="empty-spark spark-one">✦</span><NonoMascot size={86} wave lively /><span className="empty-spark spark-two">✧</span></div>
    <b>{title}</b>
    {hint && <p>{hint}</p>}
    {children}
  </div>
)

// Request small posters only when near the viewport. Legacy originals are opt-in.
export function AssetThumb({ a, className = '' }) {
  const target = useRef(null), [visible, setVisible] = useState(false)
  useEffect(() => {
    if (!target.current || visible) return
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { setVisible(true); observer.disconnect() }
    }, { rootMargin: '120px' })
    observer.observe(target.current); return () => observer.disconnect()
  }, [visible])
  const poster = assetThumbnailUrl(a), status = useThumbnailStatus(a.id)
  const [failedPoster, setFailedPoster] = useState(null)
  const k = KINDS[a.kind] || KINDS.other
  if (a.kind === 'image' && status === 'pending' && !a.thumbAt) return <div ref={target} className={'athumb file ' + className} style={{ '--k': k.color }}><Icon n="image" size={26} /><span>正在生成预览图…</span></div>
  if (['image', 'model'].includes(a.kind) && poster && poster !== failedPoster) return <div ref={target} className={'athumb model-thumb ' + className}>
    {visible && <img src={poster} alt={a.name + ' 预览图'} loading="lazy" decoding="async" onError={() => setFailedPoster(poster)} />}
    {a.kind === 'model' && <span><Icon n="cube" size={13} />3D</span>}
  </div>
  if (a.kind === 'image') {
    return <div ref={target} className={'athumb file ' + className} style={{ '--k': k.color, background: grad(hueOf(a.name)) }}><Icon n="image" size={26} /><b>图片</b><span>打开后按需查看</span></div>
  }
  return (
    <div ref={target} className={'athumb file ' + className} style={{ '--k': k.color }}>
      <Icon n={a.kind === 'model' ? 'cube' : 'file'} size={30} />
      <b>{k.label}</b>
      <span>{a.kind === 'model' ? status === 'pending' ? '正在生成预览图…' : status === 'failed' ? '预览图生成失败，打开后可重试' : '打开可旋转查看' : a.name.split('.').pop()?.toUpperCase()}</span>
    </div>
  )
}

export function useDropZone(onFiles) {
  const [over, setOver] = useState(false)
  const depth = useRef(0)
  return {
    over,
    props: {
      onDragEnter: (e) => { if (e.dataTransfer.types.includes('Files')) { depth.current++; setOver(true) } },
      onDragLeave: () => { depth.current = Math.max(0, depth.current - 1); if (!depth.current) setOver(false) },
      onDragOver: (e) => e.dataTransfer.types.includes('Files') && e.preventDefault(),
      onDrop: (e) => {
        if (!e.dataTransfer.files.length) return
        e.preventDefault(); depth.current = 0; setOver(false)
        onFiles([...e.dataTransfer.files])
      },
    },
  }
}

export function pickFiles(accept, multiple = true) {
  return new Promise((res) => {
    const i = document.createElement('input')
    i.type = 'file'; i.multiple = multiple
    if (accept) i.accept = accept
    i.hidden = true
    const finish = files => { i.remove(); res(files) }
    i.onchange = () => finish([...i.files])
    i.oncancel = () => finish([])
    // Keep a real DOM node alive until the picker closes (including embedded browsers).
    document.body.appendChild(i)
    try { i.click() } catch { finish([]) }
  })
}
