import { randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual, createHash } from 'node:crypto'
import { promisify } from 'node:util'
import { fail, text } from './validation.js'
import { createTokens } from './tokens.js'

const scrypt = promisify(scryptCallback)
const hash = value => createHash('sha256').update(value).digest('hex')
const COLORS = ['#ff8a5b', '#6ee7b7', '#7aa2ff', '#ffd166', '#b48cff']
export function createAuth(repo, { secureCookies = false } = {}) {
  const { db } = repo
  const tokens = createTokens(repo)
  const cookieName = 'lotus_session'
  const cookie = (token, age) => `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secureCookies ? '; Secure' : ''}`
  const sessionToken = req => {
    const token = (req.headers.cookie || '').split(';').map(x => x.trim()).find(x => x.startsWith(cookieName + '='))?.slice(cookieName.length + 1)
    return token && /^[a-f0-9]{64}$/.test(token) ? hash(token) : null
  }
  const lookup = req => {
    const token = sessionToken(req)
    if (!token) return null
    return db.prepare(`SELECT u.*, s.token, s.expires_at FROM sessions s JOIN users u ON s.user_id=u.id WHERE s.token=? AND s.expires_at>?`).get(token, Date.now()) || null
  }
  const requireUser = (req, res, next) => {
    req.user = lookup(req)
    if (!req.user) return res.status(401).json({ error: '请先登录' })
    next()
  }
  const credentials = body => {
    const username = text(body.username, '账号', 40).toLowerCase()
    if (!/^[a-z0-9][a-z0-9_.-]{1,39}$/.test(username)) fail(400, '账号须为 2–40 位字母、数字、点、下划线或短横线')
    const password = body.password
    if (typeof password !== 'string' || password.length < 8 || password.length > 128) fail(400, '密码须为 8–128 位')
    return { username, password }
  }
  const passwordHash = async password => {
    const salt = randomBytes(16).toString('hex')
    return `${salt}:${Buffer.from(await scrypt(password, salt, 64)).toString('hex')}`
  }
  const createUser = async (body, admin = false) => {
    const { username, password } = credentials(body)
    const name = text(body.name, '昵称', 40)
    const encoded = await passwordHash(password)
    // Recheck setup/invitation after the async password hash; simultaneous setup cannot create two admins.
    return repo.tx(() => {
      if (admin && db.prepare('SELECT COUNT(*) AS n FROM users').get().n) fail(409, '初始化已完成，请登录')
      if (!admin && process.env.ALLOW_PUBLIC_REGISTRATION !== 'true' && (!repo.setting('invite') || body.inviteCode !== repo.setting('invite'))) fail(403, '邀请码无效，请联系管理员')
      if (db.prepare('SELECT id FROM users WHERE username=?').get(username)) fail(409, '账号已存在')
      const userId = 'u_' + randomUUID()
      const count = db.prepare('SELECT COUNT(*) AS n FROM users').get().n
      db.prepare('INSERT INTO users VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(userId, username, encoded, name, COLORS[count % COLORS.length], admin ? '管理员' : '成员', admin ? 'admin' : 'member', Date.now())
      if (admin) {
        repo.setSetting('invite', randomBytes(18).toString('hex'))
        repo.put('canvases', { id: 'main', title: '灵感收集箱', desc: '随手丢，之后再整理', author: userId, createdAt: Date.now(), updatedAt: Date.now() })
      }
      repo.touch()
      return { ...db.prepare('SELECT * FROM users WHERE id=?').get(userId), agentToken: tokens.issue(userId) }
    })
  }
  const login = async body => {
    const { username, password } = credentials(body)
    const user = db.prepare('SELECT * FROM users WHERE username=?').get(username)
    // Perform the same expensive operation for a nonexistent account.
    const [salt, expected] = (user?.password || `${'0'.repeat(32)}:${'0'.repeat(128)}`).split(':')
    const actual = Buffer.from(await scrypt(password, salt, 64))
    if (!user || !timingSafeEqual(actual, Buffer.from(expected, 'hex'))) fail(401, '账号或密码错误')
    return user
  }
  const start = (user, res) => {
    const raw = randomBytes(32).toString('hex')
    db.prepare('DELETE FROM sessions WHERE expires_at<=?').run(Date.now())
    db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(hash(raw), user.id, Date.now() + 7 * 86400000)
    res.setHeader('Set-Cookie', cookie(raw, 7 * 86400))
  }
  const logout = (req, res) => {
    db.prepare('DELETE FROM sessions WHERE token=?').run(sessionToken(req))
    res.setHeader('Set-Cookie', cookie('', 0))
  }
  return { lookup, requireUser, createUser, login, start, logout }
}
