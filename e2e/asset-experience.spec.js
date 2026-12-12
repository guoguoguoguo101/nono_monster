import { test, expect } from '@playwright/test'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import path from 'node:path'
import { createApplication } from '../server/app.js'
test.use({ actionTimeout: 15000 })

test('complete sidebar, persisted resizing, safe text preview and upload-time image thumbnails', async ({ browser }) => {
  test.setTimeout(120000)
  const root = path.resolve('.test-data'); mkdirSync(root, { recursive: true })
  const directory = mkdtempSync(path.join(root, 'asset-experience-'))
  const app = createApplication({ dataDir: directory }), textTransfers = []
  app.server.on('request', (req, res) => {
    if (req.headers.range) res.on('finish', () => textTransfers.push({ status: res.statusCode, bytes: Number(res.getHeader('Content-Length')) }))
  })
  app.server.listen(0, '127.0.0.1'); await once(app.server, 'listening')
  const origin = `http://127.0.0.1:${app.server.address().port}`
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 } })
  const page = await context.newPage(), errors = []
  page.on('pageerror', e => errors.push(e.message))
  try {
    await context.request.post(origin + '/api/setup', { data: { username: 'owner', password: 'asset-test-password', name: '设计师' } })
    const created = await (await context.request.post(origin + '/api/actions', { data: { action: 'createCanvas', title: '素材整理与在线预览' } })).json()
    const canvasId = created.result
    const upload = async (name, buffer, current = false) => {
      const res = await context.request.post(origin + '/api/files', { multipart: { name, file: { name, mimeType: 'application/octet-stream', buffer: Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer) }, ...(current ? { canvasId } : {}) } })
      expect(res.status()).toBe(201); return (await res.json()).asset
    }
    const literal = '# 设计说明\n\n支持中文文本与 Markdown 源文预览。\n<img src=x onerror="window.__previewExecuted=true">'
    await upload('AGENTS.md', literal, true)
    await upload('中文编码说明.txt', Buffer.concat([Buffer.from([255,254]), Buffer.from('UTF-16 中文说明：保留原始文本。', 'utf16le')]), true)
    await upload('大型日志.log', 'large-start\n' + '这是日志内容 abc\n'.repeat(100000), true)
    for (let i = 0; i < 17; i++) await upload('很长的文件名称_用于检验右侧素材列表不会把第二列挤出屏幕_' + i + '.md', '# 资料 ' + i, i % 2 === 0)
    await page.goto(origin + '/#/assets')
    const base64 = await page.evaluate(() => {
      const c = document.createElement('canvas'); c.width = 1600; c.height = 1000
      const x = c.getContext('2d'), image = x.createImageData(c.width, c.height)
      let seed = 9
      for (let i = 0; i < image.data.length; i += 4) { seed = (seed * 1664525 + 1013904223) >>> 0; image.data[i] = seed & 255; image.data[i+1] = (seed >>> 8) & 255; image.data[i+2] = (seed >>> 16) & 255; image.data[i+3] = 255 }
      x.putImageData(image, 0, 0); return c.toDataURL('image/png').split(',')[1]
    })
    const image = Buffer.from(base64, 'base64'), name = '大图上传自动生成缩略图.png'
    const chooser = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: '上传文件', exact: true }).click()
    await (await chooser).setFiles({ name, mimeType: 'image/png', buffer: image })
    const imageCard = page.locator('.acard', { hasText: name })
    await expect(imageCard.locator('.model-thumb img')).toBeVisible({ timeout: 30000 })
    const state = await (await context.request.get(origin + '/api/state')).json()
    const imageMeta = state.assets.find(a => a.name === name)
    expect(imageMeta.thumbAt).toBeGreaterThan(0)
    const poster = await context.request.get(origin + '/api/files/' + imageMeta.id + '/thumbnail')
    expect((await poster.body()).length).toBeLessThan(image.length / 4)
    await page.goto(origin + '/#/c/' + canvasId)
    await expect(page.getByText('● 同步已连接')).toBeVisible()
    await page.locator('.side .tabs').getByRole('button', { name: '素材', exact: true }).click()
    await expect(page.locator('.side .asset')).toHaveCount(state.assets.length)
    const grid = page.locator('.side .assets')
    const assertContained = async () => {
      expect(await grid.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
      const bounds = await page.locator('.side').boundingBox()
      for (const card of await page.locator('.side .asset').all()) { const rect = await card.boundingBox(); expect(rect.x).toBeGreaterThanOrEqual(bounds.x); expect(rect.x + rect.width).toBeLessThanOrEqual(bounds.x + bounds.width + 1) }
    }
    await assertContained()
    const separator = page.getByRole('separator', { name: '调整侧栏宽度', exact: true })
    const handle = await separator.boundingBox(), start = Number(await separator.getAttribute('aria-valuenow'))
    await page.mouse.move(handle.x + handle.width / 2, handle.y + 100)
    await page.mouse.down(); await page.mouse.move(handle.x - 165, handle.y + 100, { steps: 10 }); await page.mouse.up()
    await expect.poll(async () => Number(await separator.getAttribute('aria-valuenow'))).toBeGreaterThan(start + 150)
    const saved = Number(await separator.getAttribute('aria-valuenow'))
    await page.reload()
    await expect(page.getByRole('separator', { name: '调整侧栏宽度', exact: true })).toHaveAttribute('aria-valuenow', String(saved))
    await page.locator('.side .tabs').getByRole('button', { name: '素材', exact: true }).click()
    await assertContained()
    await page.getByLabel('侧栏素材范围').selectOption('current')
    await expect(page.locator('.side .asset')).toHaveCount(state.assets.filter(a => a.canvasId === canvasId).length)
    await page.getByLabel('侧栏素材范围').selectOption('all')
    const textCard = page.locator('.side .asset', { hasText: 'AGENTS.md' })
    await textCard.locator('.side-asset-preview').click()
    await expect(page.getByLabel('AGENTS.md 文本内容', { exact: true })).toContainText(literal)
    expect(await page.evaluate(() => window.__previewExecuted)).toBeUndefined()
    expect(await page.locator('.fc-info b').count()).toBe(0)
    await page.screenshot({ path: '../outputs/text-preview-local.png', fullPage: true })
    await page.locator('.pv-head .icon-btn').click()
    await page.locator('.side .asset', { hasText: '中文编码说明.txt' }).locator('.side-asset-preview').click()
    await expect(page.getByLabel('中文编码说明.txt 文本内容')).toContainText('UTF-16 中文说明')
    await page.locator('.pv-head .icon-btn').click()
    await page.locator('.side .asset', { hasText: '大型日志.log' }).locator('.side-asset-preview').click()
    await expect(page.locator('.text-preview-notice')).toBeVisible()
    await expect(page.getByLabel('大型日志.log 文本内容')).toContainText('large-start')
    expect(textTransfers.some(t => t.status === 206 && t.bytes === 1024 * 1024)).toBe(true)
    await page.locator('.pv-head .icon-btn').click()
    await textCard.locator('.side-asset-insert').click()
    await expect(page.locator('.fc-info b', { hasText: 'AGENTS.md' })).toBeVisible()
    await page.locator('.side .asset', { hasText: name }).locator('.side-asset-insert').click()
    await page.getByRole('button', { name: '查看全图', exact: true }).click()
    await page.screenshot({ path: '../outputs/canvas-sidebar-local.png', fullPage: true })
    await page.getByRole('separator', { name: '调整侧栏宽度', exact: true }).focus()
    await page.keyboard.press('Home')
    await assertContained()
    await page.setViewportSize({ width: 1100, height: 800 }); await assertContained()
    await page.locator('.side .asset').last().scrollIntoViewIfNeeded()
    await expect(page.locator('.side .asset').last()).toBeVisible()
    expect(errors).toEqual([])
  } finally { await context.close(); await app.close(); rmSync(directory, { recursive: true, force: true }) }
})
