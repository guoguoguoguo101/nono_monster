import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import { createApplication } from '../app.js'

test('legacy dimension fields cannot reject a valid image or admit a corrupt image', async t => {
  const root = path.resolve('.test-data'); mkdirSync(root, { recursive: true })
  const dir = mkdtempSync(path.join(root, 'upload-dimensions-'))
  const app = createApplication({ dataDir: dir, objectStorage: null })
  app.server.listen(0, '127.0.0.1'); await once(app.server, 'listening')
  t.after(async () => { await app.close(); assert.ok(dir.startsWith(root + path.sep)); rmSync(dir, { recursive: true, force: true }) })
  const origin = 'http://127.0.0.1:' + app.server.address().port
  const setup = await fetch(origin + '/api/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'owner', password: 'dimension-test-password', name: 'Owner' }) })
  const cookie = setup.headers.get('set-cookie').split(';')[0]
  const jpeg = await sharp({ create: { width: 828, height: 1124, channels: 3, background: '#4488cc' } }).jpeg().toBuffer()
  const upload = (bytes, fields) => {
    const form = new FormData(); form.set('file', new Blob([bytes], { type: 'image/jpeg' }), 'image.jpg')
    for (const [k, v] of Object.entries(fields)) form.set(k, v)
    return fetch(origin + '/api/files', { method: 'POST', headers: { Cookie: cookie }, body: form })
  }
  for (const fields of [{}, { w: 'undefined', h: 'undefined' }, { w: '0', h: '' }, { w: 'NaN' }, { w: '1', h: '2' }]) {
    const response = await upload(jpeg, fields), data = await response.json()
    assert.equal(response.status, 201, JSON.stringify(data))
    assert.deepEqual({ w: data.asset.w, h: data.asset.h }, { w: 828, h: 1124 })
  }
  const before = app.repo.list('assets').length
  const invalid = await upload(Buffer.from('invalid image'), { w: '828', h: '1124' })
  assert.equal(invalid.status, 415)
  assert.equal((await invalid.json()).code, 'INVALID_IMAGE')
  assert.equal(app.repo.list('assets').length, before)
})
