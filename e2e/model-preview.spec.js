import { test, expect } from '@playwright/test'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import path from 'node:path'
import { createApplication } from '../server/app.js'
import { modelFixture } from './fixtures/model.js'
import sharp from 'sharp'

test.use({ launchOptions: { args: ['--enable-unsafe-swiftshader'] } })
test('local upload poster, no model redownload, 4 Mbps progress, cancellation and persistent HTTP cache', async ({ browser }) => {
  test.setTimeout(120000)
  const root = path.resolve('.test-data'); mkdirSync(root, { recursive: true })
  const directory = mkdtempSync(path.join(root, 'model-browser-'))
  const app = createApplication({ dataDir: directory })
  const transfers = []
  app.server.on('request', (req, res) => {
    if (/^\/api\/files\/f_[^/?]+$/.test(req.url)) res.on('finish', () => transfers.push({ method: req.method, status: res.statusCode, bytes: res.statusCode === 304 || req.method === 'HEAD' ? 0 : Number(res.getHeader('Content-Length') || 0) }))
  })
  app.server.listen(0, '127.0.0.1'); await once(app.server, 'listening')
  const origin = `http://127.0.0.1:${app.server.address().port}`
  const context = await browser.newContext({ viewport: { width: 1400, height: 920 } })
  const errors = [], page = await context.newPage()
  page.on('pageerror', e => errors.push(e.message))
  try {
    await context.request.post(origin + '/api/setup', { data: { username: 'owner', password: 'model-test-password', name: '设计师' } })
    await page.goto(origin + '/#/assets')
    const chooser = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: '上传文件', exact: true }).click()
    await (await chooser).setFiles({ name: '3D 预览验证.glb', mimeType: 'model/gltf-binary', buffer: modelFixture(3 * 1024 * 1024) })
    const card = page.locator('.acard', { hasText: '3D 预览验证.glb' })
    await expect(card.locator('.model-thumb img')).toBeVisible({ timeout: 45000 })
    await expect.poll(() => card.locator('.model-thumb img').evaluate(i => i.complete && i.naturalWidth > 0)).toBe(true)
    const model = (await (await context.request.get(origin + '/api/state')).json()).assets.find(a => a.kind === 'model')
    const posterStats = async () => sharp(await (await context.request.get(origin + '/api/files/' + model.id + '/thumbnail')).body()).stats()
    expect((await posterStats()).channels.some(c => c.stdev > 1)).toBe(true)
    await card.click()
    await expect(page.locator('.model-preview')).toHaveAttribute('data-phase', 'ready', { timeout: 30000 })
    expect(transfers.filter(t => t.method === 'GET')).toHaveLength(0)
    // Existing blank captures must be repairable even though thumbAt is already set.
    const blank = await sharp({ create: { width: 320, height: 240, channels: 3, background: '#eef2fb' } }).jpeg().toBuffer()
    await context.request.post(origin + '/api/files/' + model.id + '/thumbnail', { multipart: { file: { name: 'blank.jpg', mimeType: 'image/jpeg', buffer: blank } } })
    await page.getByRole('button', { name: '重新生成预览图', exact: true }).click()
    await expect(page.getByText('预览图已更新', { exact: true })).toBeVisible()
    expect((await posterStats()).channels.some(c => c.stdev > 1)).toBe(true)
    await page.screenshot({ path: '../outputs/model-preview-local-ready.png', fullPage: true })
    await page.locator('.pv-head .icon-btn').click()
    const cdp = await context.newCDPSession(page)
    await cdp.send('Network.enable')
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 40, downloadThroughput: 500000, uploadThroughput: -1 })
    await page.reload()
    await card.click()
    await expect(page.getByRole('progressbar', { name: '模型下载进度' })).toBeVisible()
    await expect.poll(() => page.getByRole('progressbar').getAttribute('aria-valuenow')).not.toBe('0')
    await expect(page.locator('.model-poster')).toBeVisible()
    await page.screenshot({ path: '../outputs/model-preview-local-loading.png', fullPage: true })
    await page.getByRole('button', { name: '停止加载', exact: true }).click()
    await expect(page.locator('.model-preview')).toHaveAttribute('data-phase', 'cancelled')
    await page.getByRole('button', { name: '重新加载', exact: true }).click()
    await expect(page.locator('.model-preview')).toHaveAttribute('data-phase', 'ready', { timeout: 30000 })
    await page.locator('.pv-head .icon-btn').click()
    await page.reload()
    const before = transfers.length
    await card.click()
    await expect(page.locator('.model-preview')).toHaveAttribute('data-phase', 'ready', { timeout: 30000 })
    expect(transfers.slice(before).some(t => t.method === 'GET' && t.status === 304 && t.bytes === 0)).toBe(true)
    expect(errors).toEqual([])
  } finally { await context.close(); await app.close(); rmSync(directory, { recursive: true, force: true }) }
})
