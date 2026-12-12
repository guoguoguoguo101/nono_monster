import { randomBytes, randomUUID, createHash } from 'node:crypto'
import { fail, text } from './validation.js'
import { canCanvas } from './permissions.js'

export const TOKEN_SCOPES = ['canvas:read', 'canvas:create', 'canvas:write', 'assets:read', 'assets:write']
const digest = value => createHash('sha256').update(value).digest('hex')
export function createTokens(repo) {
  const { db } = repo
  const publicToken = row => ({ id: row.id, name: row.name, prefix: row.prefix, scopes: JSON.parse(row.scopes), canvasIds: JSON.parse(row.canvas_ids), createdAt: row.created_at, expiresAt: row.expires_at, lastUsedAt: row.last_used_at, revokedAt: row.revoked_at })
  const issue = (userId, input = {}) => {
    if (!input || typeof input !== 'object' || Array.isArray(input)) fail(400, 'Token 配置格式错误')
    const name = text(input.name || '个人 Agent', 'Token 名称', 80)
    const scopes = input.scopes ?? TOKEN_SCOPES
    if (!Array.isArray(scopes) || !scopes.length || scopes.some(s => !TOKEN_SCOPES.includes(s))) fail(400, '无效的 Token 权限')
    const canvasIds = input.canvasIds ?? null
    const user = db.prepare('SELECT * FROM users WHERE id=?').get(userId)
    if (!user) fail(401, '账号不存在')
    if (canvasIds !== null && (!Array.isArray(canvasIds) || !canvasIds.length || canvasIds.length > 100 || canvasIds.some(k => typeof k !== 'string' || !canCanvas(user, repo.get('canvases', k), scopes.includes('canvas:write'))))) fail(400, '无效的画布授权范围')
    const days = input.expiresInDays ?? 90
    if (!Number.isInteger(days) || days < 1 || days > 365) fail(400, '有效期须为 1–365 天')
    if (db.prepare('SELECT count(*) n FROM api_tokens WHERE user_id=? AND revoked_at IS NULL AND expires_at>?').get(userId, Date.now()).n >= 20) fail(409, '有效 Token 数量已达上限，请先撤销旧 Token')
    const token = 'nono_' + randomBytes(32).toString('base64url')
    const row = { id: 'tok_' + randomUUID(), user_id: userId, name, prefix: token.slice(0, 13), hash: digest(token), scopes: JSON.stringify([...new Set(scopes)]), canvas_ids: JSON.stringify(canvasIds), created_at: Date.now(), expires_at: Date.now() + days * 86400000, last_used_at: null, revoked_at: null }
    db.prepare('INSERT INTO api_tokens VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(row.id, row.user_id, row.name, row.prefix, row.hash, row.scopes, row.canvas_ids, row.created_at, row.expires_at, row.last_used_at, row.revoked_at)
    return { ...publicToken(row), token }
  }
  const authenticate = (req, res, next) => {
    const raw = /^Bearer (nono_[A-Za-z0-9_-]{43})$/.exec(req.headers.authorization || '')?.[1]
    const row = raw && db.prepare('SELECT * FROM api_tokens WHERE hash=? AND revoked_at IS NULL AND expires_at>?').get(digest(raw), Date.now())
    const user = row && db.prepare('SELECT * FROM users WHERE id=?').get(row.user_id)
    if (!user) return res.status(401).json({ error: 'Token 无效或已过期', code: 'AUTH_REQUIRED', retryable: false, requestId: req.requestId })
    req.user = user; req.apiToken = publicToken(row)
    db.prepare('UPDATE api_tokens SET last_used_at=? WHERE id=?').run(Date.now(), row.id)
    next()
  }
  const scope = (req, permission, canvasId) => {
    if (!req.apiToken.scopes.includes(permission) || (canvasId && req.apiToken.canvasIds && !req.apiToken.canvasIds.includes(canvasId))) fail(403, 'Token 没有此操作权限', 'SCOPE_DENIED')
  }
  const list = userId => db.prepare('SELECT * FROM api_tokens WHERE user_id=? ORDER BY created_at DESC').all(userId).map(publicToken)
  const ensureCurrent = req => {
    const row = db.prepare('SELECT * FROM api_tokens WHERE id=? AND revoked_at IS NULL AND expires_at>?').get(req.apiToken.id, Date.now())
    const user = row && db.prepare('SELECT * FROM users WHERE id=?').get(row.user_id)
    if (!user) fail(401, 'Token 无效或已过期', 'AUTH_REQUIRED')
    req.user = user
  }
  const revoke = (userId, tokenId) => {
    if (!db.prepare('UPDATE api_tokens SET revoked_at=? WHERE id=? AND user_id=? AND revoked_at IS NULL').run(Date.now(), tokenId, userId).changes) fail(404, 'Token 不存在或已撤销')
  }
  return { issue, authenticate, ensureCurrent, scope, list, revoke }
}
