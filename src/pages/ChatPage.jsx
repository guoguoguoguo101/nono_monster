import React from 'react'
import { Layout } from '../components/Shell.jsx'
import ChatPanel from '../components/Chat.jsx'
import { useStore } from '../lib/store.js'
import { useRoute } from '../lib/router.js'

export default function ChatPage() {
  const s = useStore()
  const { id } = useRoute()
  const channelId = id || 'general'
  const cv = s.canvases.find((c) => 'c:' + c.id === channelId)
  const projects = s.canvases.filter((c) => !c.trashed)
  const title = channelId === 'general' ? '团队综合' : cv?.title || '对话'
  return (
    <Layout active="chat">
      <div className="chat-page">
        <aside className="chan-list">
          <div className="chan-head">团队</div>
          <a href="#/chat/general" className={channelId === 'general' ? 'on' : ''}><span>💬</span>综合</a>
          <div className="chan-head sub">项目讨论</div>
          {projects.map((c) => {
            const n = s.messages.filter((m) => m.channelId === 'c:' + c.id).length
            return <a key={c.id} href={'#/chat/c:' + c.id} className={channelId === 'c:' + c.id ? 'on' : ''}><span>🖼</span>{c.title}<em>{n || ''}</em></a>
          })}
        </aside>
        <section className="chat-main">
          <header className="chat-title">
            <b>{channelId === 'general' ? '💬' : '🖼'} {title}</b>
            {cv && <a className="btn sm" href={'#/c/' + cv.id}>打开画布</a>}
          </header>
          <ChatPanel key={channelId} channelId={channelId} title={title} />
        </section>
      </div>
    </Layout>
  )
}
