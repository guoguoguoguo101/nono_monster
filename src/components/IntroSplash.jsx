import React, { useEffect, useState } from 'react'
import { NonoMascot } from './ui.jsx'

const KEY = 'nono:intro_seen'

export default function IntroSplash() {
  const [phase, setPhase] = useState(() => (sessionStorage.getItem(KEY) ? 'done' : 'show'))

  useEffect(() => {
    if (phase !== 'show') return
    sessionStorage.setItem(KEY, '1')
    const t1 = setTimeout(() => setPhase('hide'), 2000)
    const t2 = setTimeout(() => setPhase('done'), 2450)
    return () => { clearTimeout(t1); clearTimeout(t2) }
  }, [phase])

  if (phase === 'done') return null

  return (
    <div className={'intro-splash' + (phase === 'hide' ? ' hide' : '')} onClick={() => { setPhase('hide'); setTimeout(() => setPhase('done'), 400) }}>
      <div className="intro-inner">
        <div className="intro-mascot"><NonoMascot size={360} wave lively /></div>
        <h2 className="intro-title">Nono Monster</h2>
        <p className="intro-sub">很高兴，你找到这里了。</p>
      </div>
    </div>
  )
}
