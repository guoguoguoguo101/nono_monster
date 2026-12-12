import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import path from 'node:path'
import { WebSocket } from 'ws'
import { createTLSchema, defaultShapeSchemas } from '@tldraw/tlschema'
import { fileCardProps } from '../shared/file-card.js'

const origin = new URL(process.env.SMOKE_URL || 'http://127.0.0.1:18080').origin
if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(origin).hostname)) throw new Error('Container smoke checks only run against loopback addresses')
const statePath = path.resolve('.test-data/container-smoke.json')
const schema = createTLSchema({ shapes: { ...defaultShapeSchemas, 'file-card': { props: fileCardProps } } })
let cookie = ''
async function call(route, body) {
  const response = await fetch(origin + route, { method: body === undefined ? 'GET' : 'POST', headers: { Cookie: cookie, ...(body && !(body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}) }, body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body) })
  if (response.headers.get('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0]
  const data = await response.json()
  assert.ok(response.ok, `${route}: ${response.status} ${data.error || ''}`)
  return data
}
const action = (action, args) => call('/api/actions', { action, ...args })
async function connect(canvasId) {
  const sessionId = randomUUID()
  const ws = new WebSocket(origin.replace('http:', 'ws:').replace('https:', 'wss:') + `/sync/${canvasId}?sessionId=${sessionId}`, { headers: { Cookie: cookie, Origin: origin } })
  const messages = []
  ws.on('message', data => { const m = JSON.parse(data.toString()); messages.push(...(m.type === 'data' ? m.data : [m])) })
  await once(ws, 'open')
  const wait = async predicate => {
    const found = () => messages.find(predicate)
    if (found()) return found()
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { cleanup(); reject(new Error('Timed out waiting for container sync')) }, 10000)
      const check = () => { const result = found(); if (result) { cleanup(); resolve(result) } }
      const closed = () => { cleanup(); reject(new Error('Container sync closed unexpectedly')) }
      const cleanup = () => { clearTimeout(timer); ws.off('message', check); ws.off('close', closed) }
      ws.on('message', check); ws.on('close', closed)
    })
  }
  ws.send(JSON.stringify({ type: 'connect', connectRequestId: sessionId, protocolVersion: 8, lastServerClock: -1, schema: schema.serialize() }))
  const initial = await wait(m => m.type === 'connect')
  return { ws, wait, initial, push: diff => ws.send(JSON.stringify({ type: 'push', clientClock: 1, diff })), close: async () => { const closed = once(ws, 'close'); ws.close(); await closed } }
}

if (process.argv[2] === 'seed') {
  const status = await call('/api/auth')
  assert.equal(status.setupRequired, true, 'Use a fresh, isolated verification volume; existing data will not be overwritten')
  await call('/api/setup', { username: 'containercheck', password: 'container-test-only-2026', name: '容器验证' })
  const canvasId = (await action('createCanvas', { title: '容器验证项目' })).result
  const text = 'container-persistence-' + randomUUID()
  const upload = new FormData(); upload.append('file', new Blob([text]), '容器验证.txt'); upload.append('name', '容器验证.txt'); upload.append('canvasId', canvasId)
  const { asset } = await call('/api/files', upload)
  await action('updateAsset', { id: asset.id, patch: { tags: ['容器验证'] } })
  const pinId = (await action('addPin', { canvasId, x: 100, y: 200 })).result
  await action('replyPin', { id: pinId, text: '重启后应保留这条评论' })
  await action('sendMessage', { channelId: 'c:' + canvasId, text: '重启后应保留这条消息', attach: [asset.id] })
  const thumbnail = new FormData(); thumbnail.append('file', new Blob([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xd9])], { type: 'image/jpeg' }), 'thumbnail.jpg')
  await call(`/api/canvases/${canvasId}/thumbnail`, thumbnail)
  const one = await connect(canvasId), two = await connect(canvasId)
  const pageId = Object.values(one.initial.diff).map(op => op[1]).find(r => r.typeName === 'page').id
  const shapeId = 'shape:container-check'
  one.push({ [shapeId]: ['put', { id: shapeId, typeName: 'shape', type: 'file-card', x: 100, y: 100, rotation: 0, index: 'a1', parentId: pageId, isLocked: false, opacity: 1, meta: {}, props: { w: 260, h: 120, assetId: asset.id, name: asset.name, kind: 'doc', size: asset.size } }] })
  assert.equal((await one.wait(m => m.type === 'push_result')).action, 'commit')
  await two.wait(m => m.type === 'patch' && m.diff[shapeId])
  two.push({ [shapeId]: ['patch', { x: ['put', 350] }] })
  await two.wait(m => m.type === 'push_result')
  await one.wait(m => m.type === 'patch' && m.diff[shapeId])
  await Promise.all([one.close(), two.close()])
  mkdirSync(path.dirname(statePath), { recursive: true })
  writeFileSync(statePath, JSON.stringify({ origin, cookie, canvasId, assetId: asset.id, pinId, shapeId, text }), { mode: 0o600 })
  console.log('Container seed passed: account, upload, project tags, comments, chat, thumbnails and two-client WebSocket sync')
} else if (process.argv[2] === 'verify') {
  const saved = JSON.parse(readFileSync(statePath, 'utf8'))
  assert.equal(saved.origin, origin)
  cookie = saved.cookie
  const state = await call('/api/state')
  assert.ok(state.canvases.some(c => c.id === saved.canvasId && c.thumbAt))
  assert.ok(state.assets.some(a => a.id === saved.assetId && a.canvasId === saved.canvasId && a.tags.includes('容器验证')))
  assert.equal(state.comments.find(p => p.id === saved.pinId).thread[0].text, '重启后应保留这条评论')
  assert.ok(state.messages.some(m => m.channelId === 'c:' + saved.canvasId && m.attach.includes(saved.assetId)))
  const file = await fetch(origin + '/api/files/' + saved.assetId, { headers: { Cookie: cookie } })
  assert.equal(file.status, 200); assert.equal(await file.text(), saved.text)
  const client = await connect(saved.canvasId)
  assert.equal(client.initial.diff[saved.shapeId][1].x, 350)
  await client.close()
  for (const route of ['/', '/agent-guide.md', '/downloads/nonomonster-cli.tgz']) {
    const response = await fetch(origin + route)
    assert.equal(response.status, 200, route)
    if (route.endsWith('.tgz')) assert.deepEqual([...new Uint8Array(await response.arrayBuffer()).slice(0, 2)], [0x1f, 0x8b])
    else assert.ok((await response.text()).length > 100)
  }
  console.log('Container verification passed: persisted session, canvas, files, project tags, comments, chat and release downloads')
} else throw new Error('Usage: node scripts/container-smoke.js seed|verify')
