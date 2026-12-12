import React, { useState } from 'react'
import { useStore, signIn } from '../lib/store.js'
import { Logo } from '../components/ui.jsx'
import MonsterScene from '../components/MonsterScene.jsx'

export default function Login() {
  const s = useStore()
  const invite = location.hash.startsWith('#/join/') ? decodeURIComponent(location.hash.slice(7)) : ''
  const [register, setRegister] = useState(!!invite)
  const [form, setForm] = useState({ username: '', password: '', name: '', inviteCode: invite })
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const setup = s.auth === 'setup', joining = setup || register
  const field = (key, label, type = 'text', placeholder = '', props = {}) => <label>{label}<input className="input" type={type} required value={form[key]} onChange={e => setForm({ ...form, [key]: e.target.value })} placeholder={placeholder} {...props} /></label>
  const submit = async e => {
    e.preventDefault(); setBusy(true); setError('')
    try {
      await signIn(setup ? 'setup' : register ? 'register' : 'login', form)
      if (joining) location.hash = '/members'
      else if (invite) location.hash = '/'
    } catch (err) { setError(err.message) }
    finally { setBusy(false) }
  }
  return <main className="auth-page"><div className="auth-scene"><MonsterScene /></div><form className="auth-card" onSubmit={submit}>
    <Logo />
    <h1>{setup ? '创建你的 Nono Monster' : register ? '加入团队' : '回到 Nono Monster'}</h1>
    {joining && <p>{setup ? '创建首个管理员账号，邀请队友一起整理素材与想法。' : s.registrationRequiresInvite === false ? '创建自己的账号，注册后会生成个人 Agent Token。' : '填写管理员提供的邀请码，创建自己的账号。'}</p>}
    {field('username', '账号', 'text', '2–40 位字母或数字', { autoComplete: 'username', minLength: 2, maxLength: 40 })}
    {field('password', '密码', 'password', '至少 8 位', { autoComplete: joining ? 'new-password' : 'current-password', minLength: 8, maxLength: 128 })}
    {joining && field('name', '昵称', 'text', '队友怎么称呼你', { maxLength: 40 })}
    {register && !setup && s.registrationRequiresInvite !== false && field('inviteCode', '邀请码')}
    {error && <p className="auth-error" role="alert">{error}</p>}
    <button disabled={busy} className="btn primary" type="submit">{busy ? '请稍候…' : setup ? '创建管理员账号' : register ? '注册并加入' : '登录'}</button>
    {!setup && <button disabled={busy} className="btn" type="button" onClick={() => { setRegister(!register); setError('') }}>{register ? '已有账号，去登录' : s.registrationRequiresInvite === false ? '注册账号' : '使用邀请码注册'}</button>}
  </form></main>
}
