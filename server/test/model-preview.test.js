import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, existsSync } from 'node:fs'
import path from 'node:path'
import { createApplication } from '../app.js'

test('private model bytes and posters revalidate before 304; upload ownership, revocation and cleanup', async t => {
  const root = path.resolve('.test-data'); mkdirSync(root, { recursive: true })
  const directory = mkdtempSync(path.join(root, 'model-preview-'))
  const app = createApplication({ dataDir: directory })
  app.server.listen(0, '127.0.0.1'); await once(app.server, 'listening')
  t.after(async () => { await app.close(); rmSync(directory, { recursive: true, force: true }) })
  const origin = `http://127.0.0.1:${app.server.address().port}`
  const setup = await fetch(origin + '/api/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'owner', password: 'owner-password', name: 'Owner' }) })
  const owner = await setup.json(), cookie = setup.headers.get('set-cookie').split(';')[0]
  const json = async (url, body, headers = {}) => fetch(origin + url, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie, ...headers }, body: JSON.stringify(body) })
  const auth = { Authorization: 'Bearer ' + owner.agentToken.token }
  const canvas = await (await json('/api/v1/canvases', { title: 'Private model' }, auth)).json()
  const form = new FormData(); form.append('file', new Blob(['test model bytes']), 'test.glb'); form.append('canvasId', canvas.canvasId)
  const uploaded = await fetch(origin + '/api/files', { method: 'POST', headers: { Cookie: cookie }, body: form })
  assert.equal(uploaded.status, 201)
  const { asset } = await uploaded.json(), file = '/api/files/' + asset.id
  const first = await fetch(origin + file, { headers: { Cookie: cookie } }); await first.arrayBuffer()
  assert.equal(first.headers.get('cache-control'), 'private, no-cache')
  assert.match(first.headers.get('vary'), /Cookie/)
  const etag = first.headers.get('etag')
  assert.equal((await fetch(origin + file, { headers: { Cookie: cookie, 'If-None-Match': etag, 'Cache-Control': 'max-age=0' } })).status, 304)
  assert.equal((await fetch(origin + file, { headers: { 'If-None-Match': etag } })).status, 401)
  assert.equal((await fetch(origin + file, { method: 'HEAD', headers: { Cookie: cookie } })).status, 200)
  const invite = await (await fetch(origin + '/api/invite', { headers: { Cookie: cookie } })).json()
  const registered = await json('/api/register', { username: 'viewer', password: 'viewer-password', name: 'Viewer', inviteCode: invite.code })
  const member = await registered.json(), viewerCookie = registered.headers.get('set-cookie').split(';')[0]
  const share = async method => fetch(origin + '/api/v1/canvases/' + canvas.canvasId + '/members/' + member.meId, { method, headers: { ...auth, 'Content-Type': 'application/json' }, body: method === 'PUT' ? JSON.stringify({ role: 'viewer' }) : undefined })
  assert.equal((await share('PUT')).status, 200)
  const posterForm = (valid = true) => { const f = new FormData(); f.append('file', new Blob([valid ? Buffer.from('ffd8ffe000104a46494600010100000100010000ffd9', 'hex') : Buffer.from('not jpeg')], { type: 'image/jpeg' }), 'preview.jpg'); return f }
  assert.equal((await fetch(origin + file + '/thumbnail', { method: 'POST', headers: { Cookie: viewerCookie }, body: posterForm() })).status, 403)
  assert.equal((await fetch(origin + file + '/thumbnail', { method: 'POST', headers: { Cookie: cookie }, body: posterForm(false) })).status, 400)
  const thumb = await fetch(origin + file + '/thumbnail', { method: 'POST', headers: { Cookie: cookie }, body: posterForm() })
  assert.equal(thumb.status, 200); assert.ok((await thumb.json()).asset.thumbAt)
  const poster = await fetch(origin + file + '/thumbnail', { headers: { Cookie: viewerCookie } }); await poster.arrayBuffer()
  assert.equal(poster.status, 200); assert.equal(poster.headers.get('content-type'), 'image/jpeg')
  const posterEtag = poster.headers.get('etag')
  assert.equal((await fetch(origin + file + '/thumbnail', { headers: { Cookie: viewerCookie, 'If-None-Match': posterEtag, 'Cache-Control': 'max-age=0' } })).status, 304)
  assert.equal((await share('DELETE')).status, 200)
  for (const suffix of ['', '/thumbnail']) {
    assert.equal((await fetch(origin + file + suffix, { headers: { Cookie: viewerCookie, 'If-None-Match': suffix ? posterEtag : etag } })).status, 404)
    assert.equal((await fetch(origin + file + suffix, { method: 'HEAD', headers: { Cookie: viewerCookie } })).status, 404)
  }
  assert.equal((await fetch(origin + '/api/v1/assets/' + asset.id, { method: 'DELETE', headers: auth })).status, 200)
  assert.equal((await fetch(origin + '/api/v1/assets/' + asset.id + '/permanent', { method: 'DELETE', headers: auth })).status, 200)
  assert.equal(existsSync(path.join(directory, 'asset-previews', asset.id)), false)
  assert.equal((await fetch(origin + file + '/thumbnail', { headers: { Cookie: cookie } })).status, 404)
})
