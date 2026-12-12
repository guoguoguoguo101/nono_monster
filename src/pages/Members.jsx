import React, { useEffect, useState } from 'react'
import { Layout } from '../components/Shell.jsx'
import { Icon, Avatar, toast } from '../components/ui.jsx'
import { useStore, useMe, updateMember, removeMember, rotateInvite, signOut, MEMBER_COLORS } from '../lib/store.js'
import { request, notifyError } from '../lib/api.js'
import AgentAccess from '../components/AgentAccess.jsx'
import { usePageDialogs } from '../components/PageDialogs.jsx'

export default function Members() {
  const s = useStore()
  const dialogs = usePageDialogs()
  const me = useMe()
  const [busy, setBusy] = useState(false)
  const admin = me.accountRole === 'admin'
  const [inviteCode, setInviteCode] = useState('')
  const loadInvite = () => request('/api/invite').then(data => setInviteCode(data.code)).catch(notifyError)
  useEffect(() => { if (admin) loadInvite() }, [admin])
  const invite = `${location.origin}/#/join/${encodeURIComponent(inviteCode)}`

  const refreshInvite = async () => {
    setBusy(true)
    const result = await rotateInvite()
    if (result) { await loadInvite(); toast('邀请链接已更新') }
    setBusy(false)
  }

  return (
    <Layout active="members">
      <div className="page">
        <header className="page-head slim">
          <h1 className="h2">成员</h1>
          <div className="head-actions">
            <button className="btn danger" onClick={signOut}>退出登录</button>
          </div>
        </header>

        <AgentAccess />
        <div className="member-grid">
          {s.members.map((m) => {
            const mine = m.id === s.meId
            const canEdit = mine || admin
            return (
              <div key={m.id} className={'member-card' + (mine ? ' mine' : '')}>
                <Avatar id={m.id} size={52} />
                <input key={m.id + m.name} className="mc-name" disabled={!canEdit} defaultValue={m.name} onBlur={(e) => { if (e.target.value.trim() && e.target.value.trim() !== m.name) updateMember(m.id, { name: e.target.value.trim() }); else e.target.value = m.name }} />
                <input key={m.id + m.role} className="mc-role" disabled={!canEdit} defaultValue={m.role || ''} placeholder="职责" onBlur={(e) => { if (e.target.value.trim() !== m.role) updateMember(m.id, { role: e.target.value.trim() }) }} />
                {canEdit && (
                  <div className="swatches">
                    {MEMBER_COLORS.map((c) => <button key={c} className={m.color === c ? 'on' : ''} style={{ background: c }} onClick={() => updateMember(m.id, { color: c })} />)}
                  </div>
                )}
                <div className="mc-actions">
                  {mine && <span className="me">● 当前账号</span>}
                  {admin && !mine && s.members.length > 1 && (
                    <button className="btn sm danger" onClick={async () => await dialogs.confirm({title:`移除成员「${m.name}」？`,description:'该成员将无法继续访问当前站点。',confirmText:'移除成员',danger:true}) && removeMember(m.id)}>移除</button>
                  )}
                </div>
              </div>
            )
          })}
        </div>

        {admin && <div className="panel-card wide">
          <h4>邀请链接</h4>
          <div className="row">
            <input className="input" readOnly value={invite} />
            <button className="btn" onClick={() => { navigator.clipboard.writeText(invite); toast('已复制') }}>复制</button>
            <button className="btn" disabled={busy} onClick={refreshInvite}>重置</button>
          </div>
        </div>}
      </div>
    </Layout>
  )
}
