import React, { useEffect, useState } from 'react'
import { request, notifyError } from '../lib/api.js'
import { clearNewAgentToken, useStore } from '../lib/store.js'
import { toast } from './ui.jsx'

const scopes = [['canvas:read','读取画布'],['canvas:create','创建画布'],['canvas:write','修改画布'],['assets:read','读取素材'],['assets:write','上传与管理素材']]
export default function AgentAccess() {
  const s = useStore()
  const [tokens, setTokens] = useState([]), [raw, setRaw] = useState(s.newAgentToken?.token || '')
  const [busy, setBusy] = useState(false), [name, setName] = useState('我的 AI Agent')
  const [days, setDays] = useState(90), [canvasId, setCanvasId] = useState('')
  const [permissions, setPermissions] = useState(scopes.map(([key]) => key))
  const [error, setError] = useState('')
  const refresh = () => request('/api/tokens').then(r => setTokens(r.tokens)).catch(notifyError)
  useEffect(() => { refresh() }, [])
  const create = async e => {
    e.preventDefault(); setBusy(true); setError('')
    try {
      const result = await request('/api/tokens', { method: 'POST', body: { name, expiresInDays: Number(days), scopes: permissions, canvasIds: canvasId ? [canvasId] : null } })
      setRaw(result.token); clearNewAgentToken(); await refresh()
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  const revoke = async id => {
    setBusy(true)
    try { await request('/api/tokens/' + id, { method: 'DELETE' }); setRaw(''); clearNewAgentToken(); await refresh(); toast('Token 已撤销') }
    catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  return <section className="panel-card agent-access" aria-labelledby="agent-heading">
    <h2 id="agent-heading">让你的 AI 操作画布</h2>
    <p>用个人 Token 连接 CLI。Agent 可以上传设计资料、创建画布和修改元素，操作范围由你的账号及授权决定。</p>
    {raw && <div className="agent-secret">
      <label>新的个人 Token（仅显示本次）<input className="input" aria-label="新的个人 Token" readOnly value={raw} autoComplete="off" spellCheck="false" /></label>
      <div className="row"><button className="btn" onClick={async () => { try { await navigator.clipboard.writeText(raw); toast('Token 已复制') } catch { toast('请选中上方 Token 手动复制') } }}>复制 Token</button>
      <button className="btn" onClick={() => { setRaw(''); clearNewAgentToken() }}>已保存，隐藏</button></div>
      <p>将 Token 配置到你自己的 CLI 中。忘记后可以撤销并创建新的 Token。</p>
    </div>}
    <form onSubmit={create} className="agent-token-form">
      <label>用途名称<input className="input" required maxLength={80} value={name} onChange={e => setName(e.target.value)} /></label>
      <label>有效期<select className="input" value={days} onChange={e => setDays(e.target.value)}>{[7,30,90,365].map(d => <option key={d} value={d}>{d} 天</option>)}</select></label>
      <label>画布范围<select className="input" value={canvasId} onChange={e => setCanvasId(e.target.value)}><option value="">账号可访问的画布</option>{s.canvases.filter(c => !c.trashed).map(c => <option key={c.id} value={c.id}>{c.title}</option>)}</select></label>
      <fieldset><legend>允许的操作</legend>{scopes.map(([key, label]) => <label key={key}><input type="checkbox" checked={permissions.includes(key)} onChange={e => setPermissions(e.target.checked ? [...permissions,key] : permissions.filter(k => k !== key))} /> {label}</label>)}</fieldset>
      {error && <p role="alert">{error}</p>}<button className="btn primary" disabled={busy || !permissions.length}>创建新的 Token</button>
    </form>
    <div className="agent-token-list">{tokens.map(t => <div key={t.id} className="agent-token-row"><div><b>{t.name}</b><p>{t.prefix}… · {t.revokedAt ? '已撤销' : t.expiresAt <= Date.now() ? '已过期' : `有效至 ${new Date(t.expiresAt).toLocaleDateString()}`}</p><small>{t.scopes.join('，')}{t.canvasIds ? ' · 已限定画布' : ''}</small></div>{!t.revokedAt && <button className="btn sm danger" disabled={busy} onClick={() => revoke(t.id)}>撤销</button>}</div>)}</div>
    <h3>安装与连接</h3>
    <pre className="agent-code">{`npm install -g ${location.origin}/downloads/nonomonster-cli.tgz\nnonomonster auth login --server ${location.origin}\nnonomonster canvas list --json`}</pre>
    <p>登录命令会提示粘贴 Token。把 <a href="/agent-guide.md" target="_blank" rel="noreferrer">CLI 使用说明</a>交给你的 Agent，按说明操作即可。</p>
  </section>
}
