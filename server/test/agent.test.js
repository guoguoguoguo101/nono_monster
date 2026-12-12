import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { randomUUID } from 'node:crypto'
import { request as httpRequest } from 'node:http'
import { WebSocket } from 'ws'
import { createApplication } from '../app.js'

const execute = promisify(execFile)
const root = path.resolve('.test-data')
async function connect(app, cookie, canvasId) {
  const ws = new WebSocket(app.url.replace('http:', 'ws:') + '/sync/' + canvasId + '?sessionId=' + randomUUID(), { headers: { Cookie: cookie, Origin: app.url } })
  const messages = []
  ws.on('message', data => messages.push(...[JSON.parse(data.toString())].flatMap(m => m.type === 'data' ? m.data : [m])))
  await once(ws, 'open')
  const wait = async predicate => {
    const found = () => messages.find(predicate)
    if (found()) return found()
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { ws.off('message', check); reject(new Error('Timed out waiting for live Agent sync')) }, 10000)
      function check() { const value = found(); if (value) { clearTimeout(timer); ws.off('message', check); resolve(value) } }
      ws.on('message', check)
    })
  }
  ws.send(JSON.stringify({ type: 'connect', connectRequestId: randomUUID(), lastServerClock: -1, protocolVersion: 8, schema: app.rooms.schema.serialize() }))
  const connected = await wait(m => m.type === 'connect')
  return { ws, connected, wait }
}
async function fixture(t) {
  mkdirSync(root, { recursive: true })
  const directory = mkdtempSync(path.join(root, 'agent-'))
  let app
  const start = async () => { app = createApplication({ dataDir: path.join(directory, 'data') }); app.server.listen(0, '127.0.0.1'); await once(app.server, 'listening'); app.url = 'http://127.0.0.1:' + app.server.address().port; return app }
  await start()
  t.after(async () => { await app.close(); assert.ok(directory.startsWith(root + path.sep)); rmSync(directory, { recursive: true, force: true }) })
  async function call(route, { body, method = body === undefined ? 'GET' : 'POST', token, cookie, expected = 200, headers = {} } = {}) {
    const response = await fetch(app.url + route, { method, headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(cookie ? { Cookie: cookie } : {}), ...(body && !(body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body) })
    const data = await response.json()
    assert.equal(response.status, expected, `${route} returned ${response.status}: ${data.code || ''} ${data.error || ''}`)
    return { data, cookie: response.headers.get('set-cookie')?.split(';')[0] }
  }
  const admin = await call('/api/setup', { body: { username: 'owner', password: 'owner-test-password', name: 'Owner' } })
  const invite = (await call('/api/invite', { cookie: admin.cookie })).data.code
  const register = async username => call('/api/register', { body: { username, password: 'member-test-password', name: username, inviteCode: invite } })
  const alice = await register('alice'), bob = await register('bob')
  const api = async (route, options = {}) => (await call('/api/v1' + route, { token: alice.data.agentToken.token, ...options })).data
  const cli = async (...args) => {
    try {
      const { stdout } = await execute(process.execPath, ['cli/index.js', ...args, '--json'], { cwd: process.cwd(), env: { ...process.env, NONOMONSTER_SERVER: app.url, NONOMONSTER_TOKEN: alice.data.agentToken.token, NONOMONSTER_CONFIG: path.join(directory, 'cli-config.json') }, windowsHide: true, maxBuffer: 4 * 1024 * 1024 })
      return JSON.parse(stdout)
    } catch (e) { throw new Error('CLI failed: ' + (e.stdout || e.message)) }
  }
  return { directory, get app() { return app }, call, api, cli, admin, alice, bob, restart: async () => { await app.close(); return start() } }
}

test('personal tokens, private canvases, viewer/editor scopes and cookie route isolation', { timeout: 30000 }, async t => {
  const f = await fixture(t)
  const { call, api, alice, bob } = f
  assert.match(alice.data.agentToken.token, /^nono_/)
  const state = (await call('/api/state', { cookie: alice.cookie })).data
  assert.equal(JSON.stringify(state).includes('nono_'), false)
  const saved = f.app.repo.db.prepare('SELECT hash FROM api_tokens WHERE user_id=?').get(alice.data.meId)
  assert.notEqual(saved.hash, alice.data.agentToken.token)
  await call('/api/v1/me', { cookie: alice.cookie, expected: 401 })
  await call('/api/state', { token: alice.data.agentToken.token, expected: 401 })
  const { canvasId } = await api('/canvases', { body: { title: 'Private design' }, expected: 201 })
  await api('/canvases', { body: [], expected: 400 })
  await api('/canvases/' + canvasId + '/changes', { body: { baseClock: 0, dryRun: 'false', operations: [] }, headers: { 'Idempotency-Key': randomUUID() }, expected: 400 })
  const foreign = { token: bob.data.agentToken.token }
  await call('/api/v1/canvases/' + canvasId, { ...foreign, expected: 404 })
  const bobState = (await call('/api/state', { cookie: bob.cookie })).data
  assert.equal(bobState.canvases.some(c => c.id === canvasId), false)
  await call('/api/actions', { cookie: bob.cookie, body: { action: 'updateCanvas', id: canvasId, patch: { title: 'hijack' } }, expected: 404 })
  const denied = new WebSocket(f.app.url.replace('http:', 'ws:') + '/sync/' + canvasId + '?sessionId=blocked', { headers: { Cookie: bob.cookie, Origin: f.app.url } })
  await new Promise((resolve, reject) => { denied.on('unexpected-response', (_, response) => { assert.equal(response.statusCode, 404); response.resume(); denied.terminate(); resolve() }); denied.on('error', () => {}); denied.on('open', () => reject(new Error('Private socket was accepted'))) })
  await api('/canvases/' + canvasId + '/members/' + bob.data.meId, { method: 'PUT', body: { role: 'viewer' } })
  await call('/api/v1/canvases/' + canvasId + '/scene', foreign)
  const viewer = await connect(f.app, bob.cookie, canvasId)
  assert.equal(viewer.connected.isReadonly, true)
  const initialClock = (await api('/canvases/' + canvasId + '/scene')).clock
  viewer.ws.send(JSON.stringify({ type: 'push', clientClock: 1, diff: { 'page:page': ['patch', { name: ['put','Unauthorized rename'] }] } }))
  await viewer.wait(m => m.type === 'push_result' && m.clientClock === 1)
  assert.equal((await api('/canvases/' + canvasId + '/scene')).clock, initialClock)
  viewer.ws.close()
  await call('/api/v1/canvases/' + canvasId, { ...foreign, method: 'PATCH', body: { title: 'not allowed' }, expected: 404 })
  await api('/canvases/' + canvasId + '/members/' + bob.data.meId, { method: 'PUT', body: { role: 'editor' } })
  await call('/api/v1/canvases/' + canvasId, { ...foreign, method: 'PATCH', body: { title: 'Editor change' } })
  await call('/api/v1/canvases/' + canvasId + '/members/' + alice.data.meId, { ...foreign, method: 'PUT', body: { role: 'editor' }, expected: 403 })
  const scoped = (await call('/api/tokens', { cookie: alice.cookie, body: { name: 'Read only', scopes: ['canvas:read'], canvasIds: [canvasId] }, expected: 201 })).data
  await call('/api/v1/canvases/' + canvasId, { token: scoped.token })
  await call('/api/v1/canvases/' + canvasId, { token: scoped.token, method: 'PATCH', body: { title: 'No write scope' }, expected: 403 })
  await call('/api/tokens/' + scoped.id, { cookie: bob.cookie, method: 'DELETE', expected: 404 })
  await call('/api/tokens/' + scoped.id, { cookie: alice.cookie, method: 'DELETE' })
  await call('/api/v1/me', { token: scoped.token, expected: 401 })
  await api('/canvases/' + canvasId + '/members/' + bob.data.meId, { method: 'DELETE' })
  await call('/api/v1/canvases/' + canvasId + '/scene', { ...foreign, expected: 404 })
  const other = (await call('/api/tokens', { cookie: alice.cookie, body: { name: 'Expiry' }, expected: 201 })).data
  f.app.repo.db.prepare('UPDATE api_tokens SET expires_at=0 WHERE id=?').run(other.id)
  await call('/api/v1/me', { token: other.token, expected: 401 })
  await call('/api/actions', { cookie: f.admin.cookie, body: { action: 'removeMember', id: bob.data.meId } })
  await call('/api/v1/me', { ...foreign, expected: 401 })
})

test('real breathing-lamp material via CLI: create, plan, upload, update, pull, delete, undo and restart', { timeout: 120000 }, async t => {
  const f = await fixture(t)
  const sample = path.resolve('examples/breathing-lamp/nono.project.json')
  const original = JSON.parse(readFileSync(sample, 'utf8'))
  const workspace = path.resolve('..')
  const init = await f.cli('project', 'init', path.join(f.directory, 'empty'), '--title', 'New idea')
  assert.ok(init.path.endsWith('nono.project.json'))
  const logged = await f.cli('auth', 'login', '--server', f.app.url)
  assert.equal(JSON.stringify(logged).includes(f.alice.data.agentToken.token), false)
  const savedConfig = JSON.parse(readFileSync(path.join(f.directory, 'cli-config.json')))
  assert.equal(savedConfig.server, f.app.url)
  assert.equal((await f.cli('project', 'validate', sample, '--root', workspace)).files.length, 6)
  const created = await f.cli('canvas', 'create', '--title', '呼吸灯 API 验证')
  const canvasId = created.canvasId, base = '/canvases/' + canvasId
  assert.equal(created.canvas.visibility, 'private')
  const plan = await f.cli('project', 'plan', sample, '--root', workspace, '--canvas', canvasId)
  assert.equal(plan.dryRun, true)
  assert.equal((await f.api(base + '/scene')).elements.length, 0)
  assert.equal((await f.api('/assets?canvasId=' + canvasId)).assets.length, 0)
  const live = await connect(f.app, f.alice.cookie, canvasId)
  const first = await f.cli('project', 'push', sample, '--root', workspace, '--canvas', canvasId)
  await live.wait(m => m.type === 'patch' && Object.keys(m.diff).some(k => k.startsWith('shape:')))
  live.ws.close()
  assert.equal(first.created.length, 10)
  let snapshot = await f.api(base + '/scene')
  assert.equal(snapshot.elements.length, 10)
  const files = (await f.api('/assets?canvasId=' + canvasId)).assets
  assert.equal(files.length, 6)
  const again = await f.cli('project', 'push', sample, '--root', workspace, '--canvas', canvasId)
  assert.equal(again.changed, false)
  assert.equal(again.clock, first.clock)
  assert.equal((await f.api('/assets?canvasId=' + canvasId)).assets.length, 6)
  const picture = snapshot.elements.find(e => e.integration?.itemKey === 'original-reference')
  const changes = path.join(f.directory, 'changes.json')
  writeFileSync(changes, JSON.stringify({ baseClock: snapshot.clock, operations: [{ op: 'moveShape', shapeId: picture.id, x: 77, y: 99 }] }))
  const moved = await f.cli('canvas', 'apply', canvasId, '--file', changes, '--idempotency-key', 'test-move-key')
  const replay = await f.cli('canvas', 'apply', canvasId, '--file', changes, '--idempotency-key', 'test-move-key')
  assert.equal(replay.changeId, moved.changeId)
  assert.equal(replay.replayed, true)
  await f.api(base + '/changes', { body: { baseClock: first.clock, operations: [{ op: 'removeShape', shapeId: picture.id }] }, headers: { 'Idempotency-Key': randomUUID() }, expected: 409 })
  const updated = structuredClone(original)
  for (const item of updated.items) if (item.path) item.path = path.resolve(path.dirname(sample), item.path)
  updated.items[0].body = '保留纯灯光方向，接下来细化结构。'
  const localManifest = path.join(f.directory, 'nono.project.json')
  writeFileSync(localManifest, JSON.stringify(updated))
  const update = await f.cli('project', 'push', localManifest, '--root', workspace, '--canvas', canvasId)
  assert.ok(update.updated.some(i => i.itemKey === 'brief'))
  // Replace an image through the public operation while keeping its layout.
  const alternate = files.find(a => a.kind === 'image' && a.id !== picture.assetId)
  let replacementScene = await f.api(base + '/scene')
  const replaced = await f.api(base + '/changes', { body: { baseClock: replacementScene.clock, operations: [{ op: 'replaceImage', shapeId: picture.id, assetId: alternate.id }] }, headers: { 'Idempotency-Key': randomUUID() } })
  replacementScene = await f.api(base + '/scene')
  assert.equal(replacementScene.elements.find(e => e.id === picture.id).assetId, alternate.id)
  assert.equal(replacementScene.elements.find(e => e.id === picture.id).x, 77)
  await f.cli('history', 'revert', replaced.changeId, '--canvas', canvasId)
  snapshot = await f.api(base + '/scene')
  assert.equal(snapshot.elements.find(e => e.id === picture.id).x, 77)
  assert.equal(snapshot.elements.find(e => e.id === picture.id).y, 99)
  const pulled = await f.cli('project', 'pull', '--canvas', canvasId, '--project', original.project.key, '--out', path.join(f.directory, 'pulled'))
  assert.equal(pulled.files, 6)
  assert.equal(JSON.parse(readFileSync(pulled.path)).items.find(i => i.key === 'brief').body, updated.items[0].body)
  assert.equal((await f.cli('project', 'push', pulled.path, '--canvas', canvasId)).changed, false)
  const download = path.join(f.directory, 'download.png')
  await f.cli('asset', 'download', picture.assetId, '--out', download)
  assert.deepEqual(readFileSync(download), readFileSync(path.resolve(path.dirname(sample), original.items[1].path)))
  // An invalid operation must roll back earlier valid operations in the same batch.
  await f.api(base + '/changes', { body: { baseClock: snapshot.clock, operations: [{ op: 'removeShape', shapeId: picture.id }, { op: 'removeShape', shapeId: 'shape:missing' }] }, headers: { 'Idempotency-Key': randomUUID() }, expected: 404 })
  assert.ok((await f.api(base + '/scene')).elements.some(e => e.id === picture.id))
  await f.api('/assets/' + picture.assetId, { method: 'DELETE' })
  assert.ok((await f.api('/assets/' + picture.assetId)).asset.trashed)
  await f.cli('asset', 'restore', picture.assetId)
  writeFileSync(changes, JSON.stringify({ operations: [{ op: 'removeShape', shapeId: picture.id }] }))
  const removed = await f.cli('canvas', 'apply', canvasId, '--file', changes)
  assert.equal((await f.api(base + '/scene')).elements.some(e => e.id === picture.id), false)
  assert.ok((await f.api('/assets/' + picture.assetId)).asset)
  await f.cli('history', 'revert', removed.changeId, '--canvas', canvasId)
  assert.ok((await f.api(base + '/scene')).elements.some(e => e.id === picture.id))
  assert.ok((await f.cli('history', 'list', '--canvas', canvasId)).changes.length > 1)
  await f.restart()
  assert.equal((await f.api(base + '/scene')).elements.length, 10)
  assert.equal((await f.api(base + '/changes/' + moved.changeId)).changeId, moved.changeId)
  await f.cli('canvas', 'pull', canvasId, '--out', path.join(f.directory, 'scene.json'))
  await f.cli('canvas', 'update', canvasId, '--title', '已更新的呼吸灯')
  assert.equal((await f.cli('canvas', 'get', canvasId)).canvas.title, '已更新的呼吸灯')
  await f.cli('canvas', 'trash', canvasId)
  assert.ok((await f.cli('canvas', 'list', '--trash')).canvases.some(c => c.id === canvasId))
  await f.cli('canvas', 'restore', canvasId)
  assert.equal((await f.api(base + '/scene')).elements.length, 10)
  await f.cli('canvas', 'trash', canvasId)
  await f.cli('canvas', 'delete', canvasId)
  for (const a of files) { await f.cli('asset', 'delete', a.id); await f.cli('asset', 'purge', a.id) }
  assert.equal((await f.api('/assets?canvasId=' + canvasId)).assets.length, 0)
  assert.equal(readdirSync(path.join(f.directory, 'data', 'uploads')).length, 0)
})

test('downloadable standalone CLI installs without runtime dependencies', { timeout: 30000 }, async t => {
  mkdirSync(root, { recursive: true })
  const directory = mkdtempSync(path.join(root, 'cli-package-'))
  t.after(() => { assert.ok(directory.startsWith(root + path.sep)); rmSync(directory, { recursive: true, force: true }) })
  const npm = process.env.npm_execpath || path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js')
  await execute(process.execPath, [npm, 'install', '--prefix', directory, '--cache', path.resolve('.npm-cache'), '--ignore-scripts', '--offline', '--no-audit', '--no-fund', path.resolve('downloads/nonomonster-cli.tgz')], { windowsHide: true })
  const executable = path.join(directory, 'node_modules/@nonomonster/cli/index.js')
  const { stdout } = await execute(process.execPath, [executable, '--help', '--json'], { windowsHide: true })
  assert.match(JSON.parse(stdout).help, /project push/)
  assert.deepEqual(JSON.parse(readFileSync(path.join(directory, 'node_modules/@nonomonster/cli/package.json'))).dependencies, undefined)
})

test('uploads enforce dedupe, file validation, quota and revocation during streaming; optional public registration', { timeout: 30000 }, async t => {
  const f = await fixture(t)
  const { canvasId } = await f.api('/canvases', { body: { title: 'Upload checks' }, expected: 201 })
  const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1kAAAAASUVORK5CYII=', 'base64')
  const form = buffer => { const value = new FormData(); value.set('file', new Blob([buffer], { type: 'image/png' }), '概念.png'); value.set('canvasId', canvasId); return value }
  const responses = await Promise.all([1,2].map(() => fetch(f.app.url + '/api/v1/assets', { method: 'POST', headers: { Authorization: 'Bearer ' + f.alice.data.agentToken.token }, body: form(bytes) })))
  assert.ok(responses.every(r => [200,201].includes(r.status)))
  const uploaded = await Promise.all(responses.map(r => r.json()))
  assert.equal(uploaded[0].asset.id, uploaded[1].asset.id)
  assert.equal(uploaded[0].asset.name, '概念.png')
  await f.api('/assets', { body: form(Buffer.from('<script>unsafe</script>')), expected: 400 })
  const originalQuota = process.env.MAX_USER_STORAGE_MB
  try {
    process.env.MAX_USER_STORAGE_MB = String((bytes.length * 2 - 1) / 1024 / 1024)
    await f.api('/assets', { body: form(Buffer.concat([bytes, Buffer.from([0])])), expected: 413 })
  } finally { if (originalQuota === undefined) delete process.env.MAX_USER_STORAGE_MB; else process.env.MAX_USER_STORAGE_MB = originalQuota }
  const token = (await f.call('/api/tokens', { cookie: f.alice.cookie, body: { name: 'Interrupted upload' }, expected: 201 })).data
  const boundary = 'nono-test-boundary'
  const responsePromise = new Promise((resolve, reject) => {
    const request = httpRequest(f.app.url + '/api/v1/assets', { method: 'POST', headers: { Authorization: 'Bearer ' + token.token, 'Content-Type': 'multipart/form-data; boundary=' + boundary } }, response => {
      let body = ''; response.on('data', chunk => { body += chunk }); response.on('end', () => resolve({ status: response.statusCode, data: JSON.parse(body) }))
    })
    request.on('error', reject)
    request.write(`--${boundary}\r\nContent-Disposition: form-data; name="canvasId"\r\n\r\n${canvasId}\r\n--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="late.png"\r\nContent-Type: image/png\r\n\r\n`)
    f.streamingRequest = request
  })
  const deadline = Date.now() + 5000
  while (!f.app.repo.db.prepare('SELECT last_used_at FROM api_tokens WHERE id=?').get(token.id).last_used_at) {
    assert.ok(Date.now() < deadline)
    await new Promise(resolve => setImmediate(resolve))
  }
  await f.call('/api/tokens/' + token.id, { cookie: f.alice.cookie, method: 'DELETE' })
  f.streamingRequest.end(Buffer.concat([bytes, Buffer.from(`\r\n--${boundary}--\r\n`)]))
  const interrupted = await responsePromise
  assert.equal(interrupted.status, 401)
  assert.equal(interrupted.data.code, 'AUTH_REQUIRED')
  assert.equal((await f.api('/assets?canvasId=' + canvasId)).assets.length, 1)
  assert.equal(readdirSync(path.join(f.directory, 'data', 'tmp')).length, 0)
  const originalPublic = process.env.ALLOW_PUBLIC_REGISTRATION
  try {
    process.env.ALLOW_PUBLIC_REGISTRATION = 'true'
    const registration = await f.call('/api/register', { body: { username: 'public-user', password: 'public-test-password', name: 'Public' } })
    assert.match(registration.data.agentToken.token, /^nono_/)
  } finally { if (originalPublic === undefined) delete process.env.ALLOW_PUBLIC_REGISTRATION; else process.env.ALLOW_PUBLIC_REGISTRATION = originalPublic }
})
