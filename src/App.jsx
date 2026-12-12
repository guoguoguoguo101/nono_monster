import React, { useEffect } from 'react'
import { bootstrap, useStore } from './lib/store.js'
import Login from './pages/Login.jsx'
import { ShellProvider } from './components/Shell.jsx'
import IntroSplash from './components/IntroSplash.jsx'
import { useRoute } from './lib/router.js'
import Home from './pages/Home.jsx'
import Assets from './pages/Assets.jsx'
import ChatPage from './pages/ChatPage.jsx'
import Members from './pages/Members.jsx'
import Trash from './pages/Trash.jsx'
import CanvasPage from './pages/CanvasPage.jsx'
import { PageDialogsProvider } from './components/PageDialogs.jsx'

export default function App() {
  const state = useStore()
  useEffect(() => { bootstrap() }, [])
  const { page, id } = useRoute()
  if (state.auth === 'loading') return <div className="auth-page">正在连接 Nono Monster…</div>
  if (state.auth === 'error') return <div className="auth-page"><div className="auth-card"><h1>暂时连接不上</h1><p>{state.error}</p><button className="btn primary" onClick={bootstrap}>重新连接</button></div></div>
  if (state.auth !== 'ready') return <><IntroSplash /><Login /></>
  return (
    <PageDialogsProvider>
      <IntroSplash />
      <ShellProvider>
        {page === 'c' ? <CanvasPage key={id} id={id} /> :
          page === 'assets' ? <Assets /> :
          page === 'chat' ? <ChatPage /> :
          page === 'members' ? <Members /> :
          page === 'trash' ? <Trash /> :
          <Home />}
      </ShellProvider>
    </PageDialogsProvider>
  )
}
