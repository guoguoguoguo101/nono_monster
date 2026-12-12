import React, { useEffect, useState } from 'react'

export function usePanelWidth(key, initial = 320, minimum = 240, maximum = 680) {
  const max = () => Math.max(minimum, Math.min(maximum, window.innerWidth - 340))
  const clamp = n => Math.min(max(), Math.max(minimum, n))
  const [width, setWidth] = useState(() => {
    try { const n = Number(localStorage.getItem(key)); return clamp(n > 0 ? n : initial) } catch { return clamp(initial) }
  })
  useEffect(() => { const update = () => setWidth(n => clamp(n)); window.addEventListener('resize', update); return () => window.removeEventListener('resize', update) }, [])
  useEffect(() => { try { localStorage.setItem(key, String(width)) } catch { /* Storage can be disabled. */ } }, [width])
  return { width, resize: n => setWidth(clamp(n)), minimum, maximum: max() }
}
export default function ResizeHandle({ panel, label = '调整侧栏宽度' }) {
  const [drag, setDrag] = useState(null)
  return <div className="panel-resizer" role="separator" aria-label={label} aria-orientation="vertical" aria-valuemin={panel.minimum} aria-valuemax={panel.maximum} aria-valuenow={Math.round(panel.width)} tabIndex={0}
    onPointerDown={e => { if (e.button !== 0) return; e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); setDrag({ x: e.clientX, width: panel.width }) }}
    onPointerMove={e => { if (drag) panel.resize(drag.width + drag.x - e.clientX) }}
    onPointerUp={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId); setDrag(null) }}
    onPointerCancel={() => setDrag(null)} onLostPointerCapture={() => setDrag(null)}
    onKeyDown={e => { if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) { e.preventDefault(); panel.resize(e.key === 'Home' ? panel.minimum : e.key === 'End' ? panel.maximum : panel.width + (e.key === 'ArrowLeft' ? 20 : -20)) } }} />
}
