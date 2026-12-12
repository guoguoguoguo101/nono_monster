import { useEffect, useState } from 'react'

// 极简 hash 路由：#/  #/assets  #/chat  #/chat/:channel  #/trash  #/c/:canvasId
export const parseHash = () => {
  const [path, query = ''] = (location.hash.replace(/^#/, '') || '/').split('?')
  const p = path.split('/').filter(Boolean)
  return { page: p[0] || 'home', id: p[1] ? decodeURIComponent(p[1]) : null, query }
}

export function useRoute() {
  const [r, setR] = useState(parseHash)
  useEffect(() => {
    const f = () => setR(parseHash())
    window.addEventListener('hashchange', f)
    return () => window.removeEventListener('hashchange', f)
  }, [])
  return r
}

export const go = (path) => { location.hash = path }
export const openCanvas = (id, assetId = null) => go('/c/' + encodeURIComponent(id) + (assetId ? '?asset=' + encodeURIComponent(assetId) : ''))
