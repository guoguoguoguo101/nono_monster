import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, existsSync } from 'node:fs'
import path from 'node:path'
import { createApplication } from '../app.js'
import sharp from 'sharp'

test('medium image privacy, revalidation, and atomic batch deletion including derivatives', async t => {
  const root = path.resolve('.test-data'); mkdirSync(root, { recursive: true })
  const directory = mkdtempSync(path.join(root, 'image-variants-')), app = createApplication({ dataDir: directory })
  app.server.listen(0, '127.0.0.1'); await once(app.server, 'listening')
  t.after(async () => { await app.close(); rmSync(directory, { recursive: true, force: true }) })
  const origin = `http://127.0.0.1:${app.server.address().port}`
  const call = (route, body, cookie, method = 'POST', headers = {}) => fetch(origin + route, { method, headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body && !(body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body ? body instanceof FormData ? body : JSON.stringify(body) : undefined })
  const setup = await call('/api/setup', { username: 'owner', password: 'variant-test-password', name: 'Owner' })
  const owner = await setup.json(), cookie = setup.headers.get('set-cookie').split(';')[0], auth = { Authorization: 'Bearer ' + owner.agentToken.token }
  const canvas = await (await call('/api/v1/canvases', { title: 'Private image' }, null, 'POST', auth)).json()
  const originalImage = await sharp({ create: { width: 2400, height: 1800, channels: 3, background: '#4488cc' } }).png().toBuffer()
  const upload = async name => {
    const f = new FormData(); f.append('file', new Blob([originalImage], { type: 'image/png' }), name); f.append('type', 'image/png'); f.append('w', '2400'); f.append('h', '1800'); f.append('canvasId', canvas.canvasId)
    const res = await call('/api/files', f, cookie); assert.equal(res.status, 201); return (await res.json()).asset
  }
  const asset = await upload('private.png'), base = '/api/files/' + asset.id
  const derivative = valid => { const f = new FormData(); f.append('file', new Blob([valid ? Buffer.from('ffd8ffe000104a46494600010100000100010000ffd9', 'hex') : Buffer.from('<script>bad</script>')], { type: 'image/jpeg' }), 'preview.jpg'); return f }
  assert.equal((await call(base + '/preview', derivative(false), cookie)).status, 400)
  const saved = await call(base + '/preview', derivative(true), cookie)
  assert.equal(saved.status, 200); assert.ok((await saved.json()).asset.previewAt)
  assert.equal((await call(base + '/thumbnail', derivative(true), cookie)).status, 200)
  const preview = await call(base + '/preview', null, cookie, 'GET'); await preview.arrayBuffer()
  assert.equal(preview.headers.get('content-type'), 'image/jpeg')
  assert.equal(preview.headers.get('cache-control'), 'private, no-cache'); assert.match(preview.headers.get('vary'), /Cookie/)
  const etag = preview.headers.get('etag'), conditional = { 'If-None-Match': etag, 'Cache-Control': 'max-age=0' }
  assert.equal((await call(base + '/preview', null, cookie, 'GET', conditional)).status, 304)
  assert.equal((await call(base + '/preview', null, null, 'GET', conditional)).status, 401)
  const invite = await (await call('/api/invite', null, cookie, 'GET')).json()
  const memberRes = await call('/api/register', { username: 'viewer', password: 'variant-test-password', name: 'Viewer', inviteCode: invite.code })
  const member = await memberRes.json(), memberCookie = memberRes.headers.get('set-cookie').split(';')[0]
  const share = method => call('/api/v1/canvases/' + canvas.canvasId + '/members/' + member.meId, method === 'PUT' ? { role: 'viewer' } : null, null, method, auth)
  assert.equal((await share('PUT')).status, 200)
  assert.equal((await call(base + '/preview', derivative(true), memberCookie)).status, 403)
  assert.equal((await call(base + '/preview', null, memberCookie, 'GET')).status, 200)
  assert.equal((await share('DELETE')).status, 200)
  assert.equal((await call(base + '/preview', null, memberCookie, 'GET', conditional)).status, 404)
  const free = await upload('free.png'), blocked = await upload('referenced.png')
  const message = await (await call('/api/actions', { action: 'sendMessage', channelId: 'general', text: 'keep this image', attach: [blocked.id] }, cookie)).json()
  assert.equal((await call('/api/actions', { action: 'removeAssets', ids: [free.id, blocked.id] }, cookie)).status, 200)
  assert.ok(app.repo.get('assets', free.id)); assert.ok(app.repo.get('assets', blocked.id))
  assert.equal((await call('/api/actions', { action: 'deleteMessage', id: message.state.messages.find(m => m.attach?.includes(blocked.id)).id }, cookie)).status, 200)
  const removed = await call('/api/actions', { action: 'removeAssets', ids: [asset.id, free.id, blocked.id] }, cookie)
  assert.equal(removed.status, 200)
  assert.equal((await call('/api/actions', { action: 'deleteAssets', ids: [asset.id, free.id, blocked.id] }, cookie)).status, 200)
  for (const target of [path.join(directory, 'uploads', asset.id), path.join(directory, 'asset-previews', asset.id), path.join(directory, 'asset-previews', asset.id + '.preview')]) assert.equal(existsSync(target), false)
  assert.equal((await call(base + '/preview', null, cookie, 'GET', conditional)).status, 404)
})

test('legacy images generate private derivatives on demand, coalesce concurrent requests and preserve original/alpha', async t => {
  const root = path.resolve('.test-data'); mkdirSync(root, { recursive: true })
  const directory = mkdtempSync(path.join(root, 'legacy-image-')), app = createApplication({ dataDir: directory })
  app.server.listen(0, '127.0.0.1'); await once(app.server, 'listening')
  t.after(async () => { await app.close(); rmSync(directory, { recursive: true, force: true }) })
  const origin = `http://127.0.0.1:${app.server.address().port}`
  const setup = await fetch(origin + '/api/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'owner', password: 'legacy-image-password', name: 'Owner' }) })
  const cookie = setup.headers.get('set-cookie').split(';')[0]
  const original = await sharp({ create: { width: 2800, height: 1800, channels: 4, background: { r: 20, g: 90, b: 180, alpha: 0.4 } } }).png().toBuffer()
  const form = new FormData(); form.append('file', new Blob([original], { type: 'image/png' }), 'legacy.png'); form.append('type', 'image/png'); form.append('w', '2800'); form.append('h', '1800')
  const upload = await fetch(origin + '/api/files', { method: 'POST', headers: { Cookie: cookie }, body: form })
  const { asset } = await upload.json(), base = origin + '/api/files/' + asset.id
  assert.equal(asset.thumbAt, undefined); assert.equal(asset.previewAt, undefined)
  assert.equal((await fetch(base + '/preview')).status, 401)
  assert.equal(app.repo.get('assets', asset.id).previewAt, undefined)
  const revision = Number(app.repo.setting('revision'))
  const responses = await Promise.all(['/thumbnail', '/preview', '/preview'].map(suffix => fetch(base + suffix, { headers: { Cookie: cookie } })))
  for (const response of responses) assert.equal(response.status, 200)
  const thumbnail = await sharp(Buffer.from(await responses[0].arrayBuffer())).metadata()
  const mediumBytes = Buffer.from(await responses[1].arrayBuffer()), medium = await sharp(mediumBytes).metadata()
  await responses[2].arrayBuffer()
  assert.equal(Math.max(thumbnail.width, thumbnail.height), 640)
  assert.equal(Math.max(medium.width, medium.height), 1600)
  assert.equal(medium.hasAlpha, true)
  assert.equal(Number(app.repo.setting('revision')), revision + 1)
  assert.ok(app.repo.get('assets', asset.id).previewAt)
  const raw = await fetch(base, { headers: { Cookie: cookie } })
  assert.deepEqual(Buffer.from(await raw.arrayBuffer()), original)
})
