import React from 'react'
import { useStore } from '../lib/store.js'

export default function ProjectOptions({ includeTrashed = false, currentId = null, counts = null }) {
  const { canvases } = useStore()
  return <>{canvases.filter(c => includeTrashed || !c.trashed || c.id === currentId).map(c =>
    <option key={c.id} value={c.id} disabled={!!c.trashed && !includeTrashed}>
      {c.title}{c.trashed ? '（回收站）' : ''}{counts ? ` (${counts.get(c.id) || 0})` : ''}
    </option>
  )}</>
}
