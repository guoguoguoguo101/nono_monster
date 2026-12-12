import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import path from 'node:path'
import { createApplication } from '../app.js'

const execute = promisify(execFile)
test('release downloads, runtime configuration and thumbnail persistence', { timeout: 30000 }, async t => {
  // This also exercises a fresh CLI package build, not an old archive left on disk.
  await execute(process.execPath, ['scripts/pack-cli.js'], { windowsHide: true })
  const testRoot = path.resolve('.test-data')
  mkdirSync(testRoot, { recursive: true })
  const directory = mkdtempSync(path.join(testRoot, 'release-'))
  let app = createApplication({ dataDir: directory, tldrawLicenseKey: 'transport-test-public-key' })
  const listen = async () => { app.server.listen(0, '127.0.0.1'); await once(app.server, 'listening'); return `http://127.0.0.1:${app.server.address().port}` }
  let origin = await listen()
  t.after(async () => { await app.close(); assert.ok(directory.startsWith(testRoot + path.sep)); rmSync(directory, { recursive: true, force: true }) })
  const config = await (await fetch(origin + '/api/auth')).json()
  assert.equal(config.tldrawLicenseKey, 'transport-test-public-key')
  const guide = await fetch(origin + '/agent-guide.md')
  assert.equal(guide.status, 200)
  assert.match(guide.headers.get('content-type'), /text\/markdown/)
  assert.match(await guide.text(), /nonomonster auth login/)
  const archive = await fetch(origin + '/downloads/nonomonster-cli.tgz')
  assert.equal(archive.status, 200)
  const downloaded = Buffer.from(await archive.arrayBuffer())
  assert.deepEqual([...downloaded.subarray(0, 2)], [0x1f, 0x8b])
  assert.deepEqual(downloaded, readFileSync('downloads/nonomonster-cli.tgz'))

  const setup = await fetch(origin + '/api/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'owner', password: 'release-test-password', name: 'Owner' }) })
  assert.equal(setup.status, 200)
  const cookie = setup.headers.get('set-cookie').split(';')[0]
  const initial = await setup.json()
  const canvasId = initial.canvases[0].id
  const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xd9])
  const form = new FormData(); form.append('file', new Blob([bytes], { type: 'image/jpeg' }), 'thumbnail.jpg')
  const saved = await fetch(origin + `/api/canvases/${canvasId}/thumbnail`, { method: 'POST', headers: { Cookie: cookie }, body: form })
  assert.equal(saved.status, 200, await saved.text())
  const state = await (await fetch(origin + '/api/state', { headers: { Cookie: cookie } })).json()
  assert.ok(state.canvases[0].thumbAt >= initial.canvases[0].updatedAt)
  assert.equal(state.canvases[0].title, initial.canvases[0].title)
  await app.close()
  app = createApplication({ dataDir: directory })
  origin = await listen()
  const thumbnail = await fetch(origin + `/api/canvases/${canvasId}/thumbnail`, { headers: { Cookie: cookie } })
  assert.equal(thumbnail.status, 200)
  assert.match(thumbnail.headers.get('content-type'), /image\/jpeg/)
  assert.deepEqual(Buffer.from(await thumbnail.arrayBuffer()), bytes)
  const invalid = new FormData(); invalid.append('file', new Blob(['not a JPEG'], { type: 'text/plain' }), 'wrong.txt')
  assert.equal((await fetch(origin + `/api/canvases/${canvasId}/thumbnail`, { method: 'POST', headers: { Cookie: cookie }, body: invalid })).status, 400)
  assert.equal((await fetch(origin + `/api/canvases/${canvasId}/thumbnail`)).status, 401)
})
