import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import path from 'node:path'
import { once } from 'node:events'
import { createApplication } from '../app.js'

test('COS finalization rechecks revoked credentials, rejects foreign intents and cleans copied objects', async t => {
  const root = path.resolve('.test-data'); mkdirSync(root, { recursive: true })
  const directory = mkdtempSync(path.join(root, 'direct-security-')), objects = new Map()
  let afterCopy = () => {}
  const storage = { bucket: 'test-123', region: 'ap-chengdu',
    postForm: key => ({ url: 'https://test-123.cos.ap-chengdu.myqcloud.com/', fields: { key } }),
    head: async key => ({ headers: { 'content-length': objects.get(key).length, etag: 'unchanged' } }),
    copy: async (source, key) => { objects.set(key, Buffer.from(objects.get(source))); afterCopy() },
    remove: async keys => keys.forEach(key => objects.delete(key)),
  }
  const app = createApplication({ dataDir: directory, objectStorage: storage })
  app.server.listen(0, '127.0.0.1'); await once(app.server, 'listening')
  t.after(async () => { await app.close(); assert.ok(directory.startsWith(root + path.sep)); rmSync(directory, { recursive: true, force: true }) })
  const origin = 'http://127.0.0.1:' + app.server.address().port
  const setup = await fetch(origin + '/api/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'owner', password: 'test-password', name: 'Owner' }) })
  const initial = await setup.json(), token = initial.agentToken.token, cookie = setup.headers.get('set-cookie').split(';')[0]
  const prepare = await fetch(origin + '/api/v1/uploads', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'test.txt', size: 3 }) })
  assert.equal(prepare.status, 201)
  const ticket = await prepare.json(); objects.set(ticket.upload.fields.key, Buffer.from('abc'))
  const job = JSON.parse(app.repo.db.prepare('SELECT json FROM upload_intents WHERE id=?').get(ticket.uploadId).json)
  const wrongClient = await fetch(origin + '/api/uploads/' + ticket.uploadId + '/complete', { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: '{}' })
  assert.equal(wrongClient.status, 403)
  afterCopy = () => app.repo.db.prepare('UPDATE api_tokens SET revoked_at=? WHERE id=?').run(Date.now(), initial.agentToken.id)
  const complete = await fetch(origin + '/api/v1/uploads/' + ticket.uploadId + '/complete', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: '{}' })
  assert.equal(complete.status, 401)
  assert.equal(app.repo.get('assets', job.assetId), null)
  assert.equal(objects.has(job.finalKey), false)
  const browserTicket = await (await fetch(origin + '/api/uploads', { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'cancel.txt', size: 3 }) })).json()
  objects.set(browserTicket.upload.fields.key, Buffer.from('abc'))
  afterCopy = () => {
    const row = app.repo.db.prepare('SELECT json FROM upload_intents WHERE id=?').get(browserTicket.uploadId), job = JSON.parse(row.json)
    app.repo.db.prepare('UPDATE upload_intents SET json=? WHERE id=?').run(JSON.stringify({ ...job, status: 'cancelled' }), job.id)
  }
  const cancelled = await fetch(origin + '/api/uploads/' + browserTicket.uploadId + '/complete', { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: '{}' })
  assert.equal(cancelled.status, 410)
  assert.equal(app.repo.list('assets').length, 0)
})
