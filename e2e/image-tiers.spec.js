import { test, expect } from '@playwright/test'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { createApplication } from '../server/app.js'
import sharp from 'sharp'

test.use({ actionTimeout: 15000 })
test('three image tiers, visible-only gallery, canvas resolution and protected bulk deletion', async ({ browser }) => {
  test.setTimeout(120000)
  const root = path.resolve('.test-data'); mkdirSync(root, { recursive: true })
  const directory = mkdtempSync(path.join(root, 'image-tiers-')), app = createApplication({ dataDir: directory })
  const requests = []
  app.server.on('request', req => { if (req.method === 'GET' && req.url.startsWith('/api/files/')) requests.push(req.url) })
  app.server.listen(0, '127.0.0.1'); await once(app.server, 'listening')
  const origin = `http://127.0.0.1:${app.server.address().port}`
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 } }), page = await context.newPage(), errors = []
  page.on('pageerror', error => errors.push(error.message))
  try {
    await context.request.post(origin + '/api/setup', { data: { username: 'owner', password: 'image-tiers-password', name: '设计师' } })
    await page.goto(origin + '/#/assets')
    const buffer = Buffer.from(await page.evaluate(() => {
      const canvas = document.createElement('canvas'); canvas.width = 2400; canvas.height = 1400
      const ctx = canvas.getContext('2d'), pixels = ctx.createImageData(canvas.width, canvas.height)
      let seed = 17
      for (let i = 0; i < pixels.data.length; i += 4) { seed = (seed * 1664525 + 1013904223) >>> 0; pixels.data[i] = seed & 255; pixels.data[i+1] = seed >>> 8 & 255; pixels.data[i+2] = seed >>> 16 & 255; pixels.data[i+3] = 255 }
      ctx.putImageData(pixels, 0, 0); return canvas.toDataURL('image/png').split(',')[1]
    }), 'base64')
    const chooser = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: '上传文件', exact: true }).click()
    await (await chooser).setFiles({ name: '三档图片.png', mimeType: 'image/png', buffer })
    await expect.poll(async () => (await (await context.request.get(origin + '/api/state')).json()).assets[0]?.previewAt).toBeTruthy()
    const asset = (await (await context.request.get(origin + '/api/state')).json()).assets[0]
    const thumbnail = await (await context.request.get(origin + '/api/files/' + asset.id + '/thumbnail')).body()
    const mediumResponse = await context.request.get(origin + '/api/files/' + asset.id + '/preview'), medium = await mediumResponse.body()
    expect(mediumResponse.headers()['content-type']).toBe('image/webp')
    expect(medium.length).toBeLessThan(buffer.length / 2)
    expect(thumbnail.length).toBeLessThan(medium.length)
    const tiny = await sharp({ create: { width: 32, height: 24, channels: 4, background: { r: 50, g: 100, b: 200, alpha: 0.4 } } }).png().toBuffer()
    const fixtures = []
    for (let i = 1; i <= 62; i++) {
      const item = { ...asset, id: 'f_' + randomUUID(), name: '分组素材_' + String(i).padStart(3, '0') + '.png', createdAt: asset.createdAt - i * 1000 }
      // Include legacy assets with no derivatives: browsing must not fetch their originals.
      if (i > 2 && i % 2 === 0) { delete item.thumbAt; delete item.previewAt }
      writeFileSync(path.join(directory, 'uploads', item.id), tiny)
      if (item.thumbAt) writeFileSync(path.join(directory, 'asset-previews', item.id), thumbnail)
      if (item.previewAt) writeFileSync(path.join(directory, 'asset-previews', item.id + '.preview'), medium)
      app.repo.put('assets', item); fixtures.push(item)
    }
    app.repo.touch()
    requests.length = 0
    await page.reload()
    await expect(page.locator('.acard')).toHaveCount(48)
    await expect(page.getByRole('navigation', { name: '素材分页' })).toContainText('共 63 项')
    await expect(page.locator('.acard').first().locator('img')).toBeVisible()
    expect(requests.filter(url => /^\/api\/files\/f_[^/?]+(?:\?|$)/.test(url))).toHaveLength(0)
    expect(requests.filter(url => url.includes('/thumbnail')).length).toBeLessThan(25)
    await page.getByRole('button', { name: '下一页', exact: true }).click()
    await expect(page.locator('.acard')).toHaveCount(15)
    await page.getByRole('button', { name: '上一页', exact: true }).click()
    await page.locator('.acard', { hasText: '三档图片.png' }).click()
    const image = page.locator('.image-preview img')
    await expect.poll(() => image.evaluate(el => el.complete && el.naturalWidth)).toBe(1600)
    expect(requests.filter(url => /^\/api\/files\/f_[^/?]+(?:\?|$)/.test(url))).toHaveLength(0)
    await page.screenshot({ path: '../outputs/image-medium-preview-local.png', fullPage: true })
    await page.getByRole('button', { name: /^查看原图/ }).click()
    await expect.poll(() => image.evaluate(el => el.complete && el.naturalWidth)).toBe(2400)
    const downloaded = page.waitForEvent('download')
    await page.getByRole('button', { name: '下载', exact: true }).click()
    const download = await downloaded
    expect(readFileSync(await download.path()).equals(buffer)).toBe(true)
    await page.locator('.pv-head .icon-btn').click()
    const canvasId = (await (await context.request.post(origin + '/api/actions', { data: { action: 'createCanvas', title: '图片清晰度验证' } })).json()).result
    requests.length = 0
    await page.goto(origin + '/#/c/' + canvasId)
    await expect(page.getByText('● 同步已连接')).toBeVisible()
    await page.locator('.side .tabs').getByRole('button', { name: '素材', exact: true }).click()
    await page.locator('.side .asset', { hasText: '三档图片.png' }).locator('.side-asset-insert').click()
    await expect(page.locator('img.tl-image')).toHaveAttribute('src', /\/thumbnail/)
    await page.getByRole('button', { name: '查看全图', exact: true }).click()
    await expect(page.locator('img.tl-image')).toHaveAttribute('src', /\/preview/)
    expect(requests.filter(url => /^\/api\/files\/f_[^/?]+(?:\?|$)/.test(url))).toHaveLength(0)
    const bounds = await page.locator('img.tl-image').boundingBox()
    await page.mouse.dblclick(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
    await expect(page.getByRole('button', { name: /^查看原图/ })).toBeVisible()
    await page.getByRole('button', { name: '关闭文件预览' }).click()
    await page.goto(origin + '/#/assets')
    await page.getByPlaceholder('搜索文件名、标签、项目…').fill('分组素材_00')
    await page.getByRole('button', { name: '批量管理', exact: true }).click()
    await page.getByRole('button', { name: '全选 / 取消本页', exact: true }).click()
    await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(9)
    await page.getByRole('button', { name: '全选 / 取消本页', exact: true }).click()
    await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(0)
    await page.getByRole('button', { name: '全选筛选结果', exact: true }).click()
    await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(9)
    await page.getByRole('button', { name: '取消选择', exact: true }).click()
    await page.getByRole('checkbox', { name: '选择素材 分组素材_001.png', exact: true }).click()
    await page.getByRole('checkbox', { name: '选择素材 分组素材_002.png', exact: true }).click()
    // Card clicks always preview, even while batch mode is active or items are selected.
    for (const name of ['分组素材_001.png', '分组素材_003.png']) {
      await page.locator('.acard', { hasText: name }).locator('.ainfo b').click()
      await expect(page.locator('.preview .pv-name')).toHaveValue(name)
      await page.locator('.pv-head .icon-btn').click()
      await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(2)
    }
    await page.getByRole('checkbox', { name: '选择素材 分组素材_002.png', exact: true }).click()
    await expect(page.locator('.modal.preview')).toHaveCount(0)
    await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(1)
    await page.getByRole('checkbox', { name: '选择素材 分组素材_002.png', exact: true }).click()
    const message = await (await context.request.post(origin + '/api/actions', { data: { action: 'sendMessage', channelId: 'general', text: '引用测试', attach: [fixtures[0].id] } })).json()
    await page.screenshot({ path: '../outputs/asset-bulk-delete-local.png', fullPage: true })
    await page.getByRole('button', { name: '移到回收站（2）', exact: true }).click()
    await expect(page.getByRole('alertdialog')).toContainText('聊天')
    await page.getByRole('alertdialog').getByRole('button', { name: '移到回收站', exact: true }).click()
    await expect(page.getByRole('checkbox', { name: '选择素材 分组素材_001.png', exact: true })).toHaveCount(0)
    expect(app.repo.get('assets', fixtures[1].id).trashed).toBeTruthy()
    await page.getByRole('link', { name: '回收站', exact: true }).click()
    for(const item of fixtures.slice(0,2)) {
      await page.locator('.trash-asset',{hasText:item.name}).getByRole('button',{name:'永久删除',exact:true}).click()
      await page.getByRole('alertdialog').getByRole('button',{name:'永久删除',exact:true}).click()
      await expect(page.locator('.trash-asset',{hasText:item.name})).toHaveCount(0)
    }
    for (const item of fixtures.slice(0,2)) for (const filename of [path.join(directory, 'uploads', item.id), path.join(directory, 'asset-previews', item.id), path.join(directory, 'asset-previews', item.id + '.preview')]) expect(existsSync(filename)).toBe(false)
    expect(errors).toEqual([])
  } finally { await context.close(); await app.close(); rmSync(directory, { recursive: true, force: true }) }
})
