import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { once } from 'node:events'
import { WebSocket } from 'ws'
import { createApplication } from '../app.js'

async function start(dataDir, extra = {}) {
  const app = createApplication({ dataDir, ...extra })
  app.server.listen(0, '127.0.0.1')
  await once(app.server, 'listening')
  app.url = `http://127.0.0.1:${app.server.address().port}`
  return app
}
function client(app, initialCookie = '') {
  let cookie = initialCookie
  return {
    get cookie() { return cookie },
    async call(route, body, expected = 200, headers = {}) {
      const response = await fetch(app.url + route, {
        method: body === undefined ? 'GET' : 'POST', headers: { Cookie: cookie, ...(body && !(body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}), ...headers },
        body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
      })
      if (response.headers.get('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0]
      const result = await response.json()
      assert.equal(response.status, expected, `${route}: ${JSON.stringify(result)}`)
      return result
    },
    action(action, args = {}, expected = 200) { return this.call('/api/actions', { action, ...args }, expected) },
  }
}
async function syncClient(app, cookie, canvasId, sessionId) {
  const ws = new WebSocket(app.url.replace('http:', 'ws:') + `/sync/${canvasId}?sessionId=${sessionId}`, { headers: { Cookie: cookie, Origin: app.url } })
  const messages = []
  ws.on('message', data => { messages.push(JSON.parse(data.toString())) })
  await once(ws, 'open')
  const wait = async predicate => {
    const found = () => messages.flatMap(m => m.type === 'data' ? m.data : [m]).find(predicate)
    if (found()) return found()
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { ws.off('message', check); reject(new Error('Timed out waiting for sync: ' + JSON.stringify(messages))) }, 5000)
      const check = () => { const value = found(); if (value) { clearTimeout(timer); ws.off('message', check); resolve(value) } }
      ws.on('message', check)
      ws.once('close', () => { clearTimeout(timer); ws.off('message', check); reject(new Error('Sync connection closed')) })
    })
  }
  ws.send(JSON.stringify({ type: 'connect', connectRequestId: sessionId, lastServerClock: -1, protocolVersion: 8, schema: app.rooms.schema.serialize() }))
  const connected = await wait(m => m.type === 'connect')
  return { ws, messages, connected, wait, push: (clock, diff) => ws.send(JSON.stringify({ type: 'push', clientClock: clock, diff })) }
}
const credentials = { username: 'owner', password: 'test-password-123', name: '管理员' }

test('accounts, transactions, files, comments, messages, realtime sync and restart durability', { timeout: 30000 }, async t => {
  const testRoot = path.resolve('.test-data')
  mkdirSync(testRoot, { recursive: true })
  const dir = mkdtempSync(path.join(testRoot, 'integration-'))
  let app = await start(dir)
  t.after(async () => {
    await app.close()
    assert.ok(path.resolve(dir).startsWith(testRoot + path.sep))
    rmSync(dir, { recursive: true, force: true })
  })
  const guest = client(app), admin = client(app)
  assert.equal((await guest.call('/api/auth')).setupRequired, true)
  await guest.call('/api/state', undefined, 401)
  await guest.call('/api/setup', credentials, 403, { Origin: 'https://hostile.example' })
  const initial = await admin.call('/api/setup', credentials)
  assert.equal(initial.members[0].accountRole, 'admin')
  assert.ok(!JSON.stringify(initial).includes('test-password'))
  await guest.call('/api/setup', { ...credentials, username: 'owner2' }, 409)
  await guest.call('/api/login', { ...credentials, password: 'incorrect-pass' }, 401)
  const invite = (await admin.call('/api/invite')).code
  const teammate = client(app)
  const user = await teammate.call('/api/register', { username: 'designer', password: 'another-password', name: '设计', inviteCode: invite })
  await teammate.call('/api/invite', undefined, 403)
  await teammate.action('rotateInvite', {}, 403)
  await teammate.action('updateMember', { id: initial.meId, patch: { name: '伪造管理员' } }, 403)
  await teammate.action('updateMember', { id: user.meId, patch: { accountRole: 'admin' } }, 400)
  await admin.action('__proto__', {}, 400)
  const created = await admin.action('createCanvas', { title: '协作项目', desc: '测试' })
  const canvasId = created.result
  await teammate.action('updateCanvas', { id: canvasId, patch: { title: '共同编辑' } })
  const comment = (await admin.action('addPin', { canvasId, x: 100, y: 200 })).result
  await teammate.action('replyPin', { id: comment, text: '评论持久化' })
  await teammate.action('deletePin', { id: comment }, 403)
  await teammate.action('updatePin', { id: comment, patch: { resolved: true } })

  const file = new FormData()
  file.append('file', new Blob(['disk content']), '说明.txt')
  file.append('name', '说明.txt')
  const asset = (await admin.call('/api/files', file, 201)).asset
  const noAuthFile = await fetch(app.url + `/api/files/${asset.id}`)
  assert.equal(noAuthFile.status, 401)
  const download = await fetch(app.url + `/api/files/${asset.id}?download=1`, { headers: { Cookie: teammate.cookie } })
  assert.equal(await download.text(), 'disk content')
  assert.ok(download.headers.get('content-disposition').startsWith('attachment'))
  const sseAbort = new AbortController()
  const sse = await fetch(app.url + '/api/events', { headers: { Cookie: teammate.cookie }, signal: sseAbort.signal })
  assert.equal(sse.headers.get('content-type'), 'text/event-stream')
  const reader = sse.body.getReader()
  await reader.read()
  await admin.action('sendMessage', { channelId: 'c:' + canvasId, text: '带附件的消息', attach: [asset.id] })
  const update = new TextDecoder().decode((await reader.read()).value)
  assert.match(update, /data: \d+/)
  sseAbort.abort()
  const message = (await teammate.call('/api/state')).messages.at(-1)
  await teammate.action('toggleReaction', { id: message.id, emoji: '👍' })
  await teammate.action('deleteMessage', { id: message.id }, 403)
  await admin.action('removeAssets', { ids: [asset.id] })
  assert.ok((await admin.call('/api/state')).assets.find(a=>a.id===asset.id).trashed)
  await admin.action('restoreAssets', { ids: [asset.id] })
  await teammate.action('removeAssets', { ids: [asset.id] }, 403)

  const one = await syncClient(app, admin.cookie, canvasId, 'one')
  const two = await syncClient(app, teammate.cookie, canvasId, 'two')
  const page = Object.values(one.connected.diff).map(op => op[1]).find(r => r.typeName === 'page').id
  const shape = (key, x, index) => ({ id: 'shape:' + key, typeName: 'shape', type: 'file-card', x, y: 0, rotation: 0, index, parentId: page, isLocked: false, opacity: 1, meta: {}, props: { w: 260, h: 120, assetId: asset.id, name: '说明.txt', kind: 'doc', size: 12 } })
  one.push(1, { 'shape:first': ['put', shape('first', 10, 'a1')] })
  two.push(1, { 'shape:second': ['put', shape('second', 20, 'a2')] })
  assert.equal((await one.wait(m => m.type === 'push_result' && m.clientClock === 1)).action, 'commit')
  assert.equal((await two.wait(m => m.type === 'push_result' && m.clientClock === 1)).action, 'commit')
  await one.wait(m => m.type === 'patch' && m.diff['shape:second'])
  await two.wait(m => m.type === 'patch' && m.diff['shape:first'])
  // Concurrent independent fields must merge rather than replace the whole snapshot.
  one.push(2, { 'shape:first': ['patch', { x: ['put', 150] }] })
  two.push(2, { 'shape:first': ['patch', { y: ['put', 250] }] })
  await one.wait(m => m.type === 'push_result' && m.clientClock === 2)
  await two.wait(m => m.type === 'push_result' && m.clientClock === 2)
  let records = app.rooms.get(canvasId).getCurrentSnapshot().documents.map(d => d.state)
  assert.equal(records.find(r => r.id === 'shape:first').x, 150)
  assert.equal(records.find(r => r.id === 'shape:first').y, 250)
  assert.equal(records.filter(r => r.typeName === 'shape').length, 2)

  const savedCookie = admin.cookie
  await app.close()
  app = await start(dir)
  const restored = client(app, savedCookie)
  const persisted = await restored.call('/api/state')
  assert.equal(persisted.comments[0].thread[0].text, '评论持久化')
  assert.deepEqual(persisted.messages[0].reactions['👍'], [user.meId])
  const three = await syncClient(app, savedCookie, canvasId, 'three')
  assert.equal(three.connected.diff['shape:first'][1].x, 150)
  assert.equal(three.connected.diff['shape:first'][1].y, 250)
  assert.equal(await (await fetch(app.url + `/api/files/${asset.id}`, { headers: { Cookie: savedCookie } })).text(), 'disk content')
  await restored.action('deleteMessage', { id: message.id })
  await restored.action('removeAssets', { ids: [asset.id] })
  await restored.action('restoreAssets', { ids: [asset.id] })
  const closed = once(three.ws, 'close')
  await restored.action('trashCanvas', { id: canvasId })
  await closed
  await restored.action('addPin', { canvasId, x: 0, y: 0 }, 409)
  await restored.action('restoreCanvas', { id: canvasId })
  assert.equal(app.rooms.get(canvasId).getCurrentSnapshot().documents.filter(d => d.state.typeName === 'shape').length, 2)
  await restored.action('trashCanvas', { id: canvasId })
  await restored.action('deleteCanvas', { id: canvasId })
  await restored.action('removeAssets', { ids: [asset.id] })
  await restored.action('deleteAssets', { ids: [asset.id] })
  assert.equal(readdirSync(path.join(dir, 'uploads')).length, 0)
  await restored.action('rotateInvite')
  const outsider = client(app)
  await outsider.call('/api/register', { username: 'outsider', password: 'new-password', name: '新用户', inviteCode: invite }, 403)
  const memberAfterRestart = client(app, teammate.cookie)
  await restored.action('removeMember', { id: user.meId })
  await memberAfterRestart.call('/api/state', undefined, 401)
  await restored.call('/api/logout', {})
  await restored.call('/api/state', undefined, 401)
})

test('bounded upload streams and untrusted file types', async t => {
  const testRoot = path.resolve('.test-data')
  mkdirSync(testRoot, { recursive: true })
  const dir = mkdtempSync(path.join(testRoot, 'upload-'))
  const app = await start(dir, { maxUploadBytes: 100 })
  t.after(async () => { await app.close(); assert.ok(dir.startsWith(testRoot + path.sep)); rmSync(dir, { recursive: true, force: true }) })
  const admin = client(app)
  await admin.call('/api/setup', credentials)
  const oversized = new FormData(); oversized.append('file', new Blob(['x'.repeat(101)]), 'large.txt')
  await admin.call('/api/files', oversized, 413)
  assert.equal(readdirSync(path.join(dir, 'tmp')).length, 0)
  const bad = new FormData(); bad.append('file', new Blob(['<script>alert(1)</script>'], { type: 'text/html' }), 'unsafe.html'); bad.append('type', 'text/html')
  const asset = (await admin.call('/api/files', bad, 201)).asset
  const response = await fetch(app.url + `/api/files/${asset.id}`, { headers: { Cookie: admin.cookie } })
  assert.equal(response.headers.get('content-type'), 'application/octet-stream')
  assert.match(response.headers.get('content-disposition'), /^attachment/)
  assert.match(response.headers.get('content-security-policy'), /sandbox/)
})

test('asset project assignment is persistent and batch changes are atomic', async t => {
  const testRoot = path.resolve('.test-data')
  mkdirSync(testRoot, { recursive: true })
  const dir = mkdtempSync(path.join(testRoot, 'asset-project-'))
  let app = await start(dir)
  t.after(async () => { await app.close(); assert.ok(dir.startsWith(testRoot + path.sep)); rmSync(dir, { recursive: true, force: true }) })
  const owner = client(app)
  await owner.call('/api/setup', credentials)
  const projectA = (await owner.action('createCanvas', { title: '项目 A' })).result
  const projectB = (await owner.action('createCanvas', { title: '项目 B' })).result
  const upload = async (name, canvasId = null) => {
    const data = new FormData()
    data.append('file', new Blob(['asset project content']), name)
    data.append('name', name)
    if (canvasId) data.append('canvasId', canvasId)
    return (await owner.call('/api/files', data, 201)).asset
  }
  const first = await upload('A.txt', projectA), second = await upload('unassigned.txt'), third = await upload('B.txt', projectB)
  assert.equal(first.canvasId, projectA)
  assert.equal(second.canvasId, null)
  assert.equal(third.canvasId, projectB)
  await owner.action('setAssetsProject', { ids: [first.id, second.id], canvasId: projectB })
  let state = await owner.call('/api/state')
  assert.equal(state.assets.find(a => a.id === first.id).canvasId, projectB)
  assert.equal(state.assets.find(a => a.id === second.id).canvasId, projectB)
  await owner.action('updateAsset', { id: first.id, patch: { canvasId: null } })
  await owner.action('setAssetsProject', { ids: [first.id, 'missing-asset'], canvasId: projectA }, 404)
  state = await owner.call('/api/state')
  assert.equal(state.assets.find(a => a.id === first.id).canvasId, null)
  await owner.action('setAssetsProject', { ids: [first.id], canvasId: 'missing-project' }, 404)
  await owner.action('setAssetsProject', { ids: [], canvasId: projectA }, 400)
  await owner.action('updateAsset', { id: first.id, patch: { canvasId: 'missing-project' } }, 404)
  const invalidUpload = new FormData(); invalidUpload.append('file', new Blob(['x']), 'invalid.txt'); invalidUpload.append('canvasId', 'missing-project')
  await owner.call('/api/files', invalidUpload, 404)
  assert.equal(readdirSync(path.join(dir, 'tmp')).length, 0)
  const inviteCode = (await owner.call('/api/invite')).code
  const viewer = client(app)
  const viewerState = await viewer.call('/api/register', { username: 'viewer', password: 'viewer-password', name: '只读成员', inviteCode })
  const originalProject = app.repo.get('canvases', projectB)
  app.repo.put('canvases', { ...originalProject, visibility: 'private', collaborators: { [viewerState.meId]: 'viewer' } })
  await viewer.action('setAssetsProject', { ids: [second.id], canvasId: projectA }, 404)
  await viewer.action('updateAsset', { id: second.id, patch: { canvasId: projectA } }, 404)
  await viewer.action('setAssetsProject', { ids: [first.id], canvasId: projectB }, 404)
  const readonlyUpload = new FormData(); readonlyUpload.append('file', new Blob(['x']), 'readonly.txt'); readonlyUpload.append('canvasId', projectB)
  await viewer.call('/api/files', readonlyUpload, 404)
  assert.equal((await owner.call('/api/state')).assets.find(a => a.id === second.id).canvasId, projectB)
  app.repo.put('canvases', originalProject)
  const cookie = owner.cookie
  await app.close()
  app = await start(dir)
  const restored = client(app, cookie)
  state = await restored.call('/api/state')
  assert.equal(state.assets.find(a => a.id === second.id).canvasId, projectB)
  await restored.action('updateCanvas', { id: projectB, patch: { title: '改名后的项目 B' } })
  await restored.action('trashCanvas', { id: projectB })
  state = await restored.call('/api/state')
  assert.equal(state.assets.find(a => a.id === second.id).canvasId, projectB)
  await restored.action('setAssetsProject', { ids: [first.id], canvasId: projectB }, 409)
  await restored.action('updateAsset', { id: first.id, patch: { canvasId: projectB } }, 409)
  await restored.action('updateAsset', { id: first.id, patch: { canvasId: projectA } })
  await restored.action('deleteCanvas', { id: projectB })
  state = await restored.call('/api/state')
  assert.equal(state.assets.find(a => a.id === first.id).canvasId, projectA)
  assert.equal(state.assets.find(a => a.id === second.id).canvasId, null)
  assert.equal(state.assets.find(a => a.id === third.id).canvasId, null)
  const file = await fetch(app.url + `/api/files/${third.id}`, { headers: { Cookie: cookie } })
  assert.equal(file.status, 200)
  assert.equal(await file.text(), 'asset project content')
  await restored.action('setAssetsProject', { ids: [first.id, second.id], canvasId: null })
  state = await restored.call('/api/state')
  assert.ok(state.assets.every(a => a.canvasId === null))
})
