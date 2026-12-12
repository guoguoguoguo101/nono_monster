import React from 'react'
import { NonoMascot } from './ui.jsx'

/** Decorative SVG and CSS only: no bitmap downloads, canvas records or extra runtime. */
export default function MonsterScene({ className = '' }) {
  return <div className={'monster-scene ' + className} aria-hidden="true">
    <svg className="scene-orbit" viewBox="0 0 380 240" fill="none">
      <path d="M38 150C-6 42 189 7 304 53s63 159-54 139S87 158 125 110" stroke="currentColor" strokeWidth="1.5" strokeDasharray="5 8" />
      <path d="m320 13 5 14 15 3-12 10 1 15-12-9-14 6 5-14-9-12 15 1Z" fill="#ffe69b" stroke="currentColor" strokeWidth="2" />
      <path d="m35 39 3 10 11 2-9 6v11l-8-6-10 3 4-10-6-8h11Z" fill="#b9edda" stroke="currentColor" strokeWidth="1.5" />
      <path d="M300 209q18-14 34 0M21 182l8-9m-8 0 9 9" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
    <div className="scene-sheet sheet-mint"><span /><span /><i /></div>
    <div className="scene-sheet sheet-yellow"><span /><span /></div>
    <div className="scene-monster"><NonoMascot size={190} wave /></div>
    <div className="scene-eye-sticker"><i /><i /></div>
  </div>
}
