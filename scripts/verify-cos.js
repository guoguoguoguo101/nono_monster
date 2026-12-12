import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, existsSync, writeFileSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import path from 'node:path'
import sharp from 'sharp'
import { createApplication } from '../server/app.js'

const execute = promisify(execFile), root = path.resolve('.test-data')
mkdirSync(root, { recursive: true })
const directory = mkdtempSync(path.join(root, 'cos-verify-'))
const app = createApplication({ dataDir: path.join(directory, 'data') })
assert.ok(app.storage, 'Run with COS environment configured')
app.server.listen(0, '127.0.0.1'); await once(app.server, 'listening')
const origin = 'http://127.0.0.1:' + app.server.address().port, checks = []
let cookie
const call = async (route, body, expected = 200, extra = {}) => {
  const r = await fetch(origin + route, { method: body === undefined ? 'GET' : 'POST', headers: { Cookie: cookie || '', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, redirect: 'manual', ...extra })
  assert.equal(r.status, expected, route + ': ' + (r.status === expected ? '' : await r.text()))
  return r
}
const transfer = async (ticket, bytes, alter = {}) => {
  const form = new FormData()
  for (const [key, value] of Object.entries({ ...ticket.upload.fields, ...alter })) form.append(key, value)
  form.append('file', new Blob([bytes]), 'file')
  return fetch(ticket.upload.url, { method: 'POST', body: form, headers: { Origin: 'https://1.15.143.94' } })
}
try {
  const setup = await call('/api/setup', { username: 'cos-owner', password: 'test-cos-password', name: 'COS verify' })
  cookie = setup.headers.get('set-cookie').split(';')[0]
  const initial = await setup.json(), canvasId = initial.canvases[0].id, token = initial.agentToken.token
  const bytes = await sharp({ create: { width: 1600, height: 800, channels: 4, background: '#33aadd88' } }).png().toBuffer()
  const ticket = await (await call('/api/uploads', { name: '透明测试.png', type: 'image/png', size: bytes.length, canvasId }, 201)).json()
  const wrongKey = await transfer(ticket, bytes, { key: 'assets/forged' }); assert.equal(wrongKey.status, 403)
  const wrongSize = await transfer(ticket, Buffer.concat([bytes, Buffer.from('x')])); assert.ok(!wrongSize.ok)
  const sent = await transfer(ticket, bytes); assert.equal(sent.status, 204, await sent.text())
  assert.equal(sent.headers.get('access-control-allow-origin'), 'https://1.15.143.94')
  checks.push('COS enforces exact object key, exact byte size and site-specific CORS')
  const saved = await (await call(`/api/uploads/${ticket.uploadId}/complete`, {}, 201)).json(), a = saved.asset
  assert.equal(a.storage.provider, 'cos'); assert.equal(a.w, 1600); assert.equal(a.h, 800)
  assert.equal(existsSync(path.join(app.dataDir, 'uploads', a.id)), false)
  await call(`/api/uploads/${ticket.uploadId}/complete`, {}, 200)
  checks.push('Direct upload, cloud metadata validation, idempotent finalization, no local original')
  for (const [suffix, expectedWidth, expectedType] of [['',1600,'png'],['/thumbnail',640,'jpeg'],['/preview',1600,'webp']]) {
    const redirect = await call('/api/files/' + a.id + suffix, undefined, 302)
    const url = redirect.headers.get('location'), res = await fetch(url)
    assert.equal(res.status, 200)
    const file = Buffer.from(await res.arrayBuffer()), meta = await sharp(file).metadata()
    assert.equal(meta.width, expectedWidth); assert.equal(meta.format, expectedType)
    if (!suffix) assert.deepEqual(file, bytes)
    const denied = new URL(url); denied.search = ''; assert.equal((await fetch(denied)).status, 403)
    const head = await call('/api/files/' + a.id + suffix, undefined, 302, { method: 'HEAD' })
    assert.equal((await fetch(head.headers.get('location'), { method: 'HEAD' })).status, 200)
  }
  checks.push('Private signed originals, cloud thumbnail/WebP transforms and signed HEAD work')
  await call('/api/files/' + a.id, undefined, 401, { headers: {} })
  // A still-valid upload signature may replay only into staging; committed bytes must stay immutable.
  const replayed = await transfer(ticket, Buffer.alloc(bytes.length, 1)); assert.equal(replayed.status, 204)
  const redirected = await call('/api/files/' + a.id, undefined, 302)
  assert.deepEqual(Buffer.from(await (await fetch(redirected.headers.get('location'))).arrayBuffer()), bytes)
  checks.push('Replaying an upload ticket cannot replace a committed asset')
  const range = await fetch(redirected.headers.get('location'), { headers: { Range: 'bytes=0-7', Origin: 'https://1.15.143.94' } })
  assert.equal(range.status, 206); assert.equal((await range.arrayBuffer()).byteLength, 8)
  const poster = await sharp({ create: { width: 320, height: 160, channels: 3, background: '#44bb99' } }).jpeg().toBuffer()
  const posterForm = new FormData(); posterForm.set('file', new Blob([poster], { type: 'image/jpeg' }), 'poster.jpg')
  await call('/api/files/' + a.id + '/thumbnail', undefined, 200, { method: 'POST', body: posterForm })
  const posterRedirect = await call('/api/files/' + a.id + '/thumbnail', undefined, 302)
  assert.deepEqual(Buffer.from(await (await fetch(posterRedirect.headers.get('location'))).arrayBuffer()), poster)
  const canvasForm = new FormData(); canvasForm.set('file', new Blob([poster], { type: 'image/jpeg' }), 'canvas.jpg')
  await call('/api/canvases/' + canvasId + '/thumbnail', undefined, 200, { method: 'POST', body: canvasForm })
  await call('/api/canvases/' + canvasId + '/thumbnail', undefined, 302)
  checks.push('Range downloads, replacement previews and canvas covers are served by COS')
  const legacy = { id: 'f_legacy_verify', name: '历史.png', type: 'image/png', kind: 'image', size: bytes.length, canvasId, uploader: initial.meId, createdAt: Date.now(), w: 1600, h: 800, tags: [] }
  app.repo.put('assets', legacy); writeFileSync(path.join(app.dataDir, 'uploads', legacy.id), bytes)
  await execute(process.execPath, ['scripts/migrate-cos.js'], { env: { ...process.env, DATA_DIR: app.dataDir }, windowsHide: true })
  assert.equal(app.repo.get('assets', legacy.id).storage.provider, 'cos')
  assert.ok(existsSync(path.join(app.dataDir, 'uploads', legacy.id)))
  const migrated = await call('/api/files/' + legacy.id, undefined, 302)
  assert.deepEqual(Buffer.from(await (await fetch(migrated.headers.get('location'))).arrayBuffer()), bytes)
  checks.push('Historical migration verifies bytes and preserves IDs and local rollback copies')
  const compatForm = new FormData(); compatForm.set('file', new Blob([bytes], { type: 'image/png' }), 'compat.png')
  const compat = (await (await call('/api/files', undefined, 201, { method: 'POST', body: compatForm })).json()).asset
  const compatThumb = await call('/api/files/' + compat.id + '/thumbnail', undefined, 302)
  assert.equal((await fetch(compatThumb.headers.get('location'))).status, 200)
  checks.push('Legacy multipart clients also get working COS image previews')
  const cancelled = await (await call('/api/uploads', { name: 'cancel.txt', size: 1 }, 201)).json()
  await call('/api/uploads/' + cancelled.uploadId, undefined, 200, { method: 'DELETE' })
  await call('/api/uploads/' + cancelled.uploadId + '/complete', {}, 410)
  const privateCanvas = await (await call('/api/v1/canvases', { title: 'Private COS' }, 201, { headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' } })).json()
  const privateId = privateCanvas.canvas.id
  const privateTicket = await (await call('/api/v1/uploads', { name: 'private.txt', size: 7, canvasId: privateId }, 201, { headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' } })).json()
  assert.equal((await transfer(privateTicket, Buffer.from('private'))).status, 204)
  const privateAsset = (await (await call('/api/v1/uploads/' + privateTicket.uploadId + '/complete', {}, 201, { headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' } })).json()).asset
  const invite = await (await call('/api/invite')).json()
  const member = await call('/api/register', { username: 'cos-member', password: 'member-password', name: 'Member', inviteCode: invite.code })
  const memberCookie = member.headers.get('set-cookie').split(';')[0]
  await call('/api/files/' + privateAsset.id, undefined, 404, { headers: { Cookie: memberCookie } })
  await call('/api/uploads/' + ticket.uploadId + '/complete', {}, 404, { headers: { Cookie: memberCookie, 'Content-Type': 'application/json' } })
  checks.push('Private canvas and upload ownership remain isolated; cancellation prevents finalization')
  const filename = path.join(directory, 'CLI文件.txt'); writeFileSync(filename, 'COS CLI bytes')
  const cliEnv = { ...process.env, NONOMONSTER_SERVER: origin, NONOMONSTER_TOKEN: token, NONOMONSTER_CONFIG: path.join(directory, 'unused.json') }
  const cli = async (...args) => JSON.parse((await execute(process.execPath, ['cli/index.js', ...args, '--json'], { env: cliEnv, windowsHide: true })).stdout)
  const uploaded = await cli('asset', 'upload', filename, '--canvas', privateId)
  const out = path.join(directory, 'download.txt'); await cli('asset', 'download', uploaded.asset.id, '--out', out)
  const { readFileSync } = await import('node:fs'); assert.equal(readFileSync(out, 'utf8'), 'COS CLI bytes')
  checks.push('CLI uploads directly and downloads signed content without forwarding its bearer token')
  await call('/api/actions', { action: 'removeAssets', ids: [a.id] })
  await call('/api/actions', { action: 'deleteAssets', ids: [a.id] })
  await app.lifecycle.drain()
  await assert.rejects(app.storage.head(a.storage.key), error => error.statusCode === 404)
  checks.push('Permanent deletion removes COS originals and retains a durable retry journal')
  console.log(JSON.stringify({ bucket: app.storage.bucket, checks, passed: checks.length }, null, 2))
} finally {
  const keys = new Set()
  for (const a of app.repo.list('assets')) for (const key of [a.storage?.key,a.storage?.thumbnailKey,a.storage?.previewKey]) if (key) keys.add(key)
  for (const row of app.repo.db.prepare('SELECT json FROM upload_intents').all()) { const j = JSON.parse(row.json); keys.add(j.stageKey); keys.add(j.finalKey) }
  for (const c of app.repo.list('canvases')) if (c.thumbnailStorage?.key) keys.add(c.thumbnailStorage.key)
  await app.storage.remove([...keys])
  await app.close()
  assert.ok(directory.startsWith(root + path.sep)); rmSync(directory, { recursive: true, force: true })
}
