import React from 'react'
import { hueOf } from '../lib/util.js'
import { NonoMascot } from './ui.jsx'

/** Thumbnails live on the server and share the login cookie. */
export default function CanvasThumb({ canvas, children, className = '' }) {
  const url = canvas.thumbAt ? `/api/canvases/${canvas.id}/thumbnail?v=${canvas.thumbAt}` : null
  return (
    <div className={'thumb ' + (url ? 'has-cover ' : 'monster-thumb ') + className} style={url ? { background: `#f4f8ff url(${url}) center/cover` } : { '--thumb-tint': ['#dce8ff', '#daf2e8', '#fff0c5'][hueOf(canvas.id)[0] % 3] }}>
      {!url && <div className="thumb-world" aria-hidden="true"><div className="thumb-paper"><i /><i /><i /></div><NonoMascot size={86} wave /><span className="thumb-star">✦</span><span className="thumb-caption">项目画布</span></div>}
      {children}
    </div>
  )
}
