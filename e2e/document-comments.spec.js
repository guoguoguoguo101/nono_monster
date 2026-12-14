import { test, expect } from '@playwright/test'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { zipSync, strToU8 } from 'fflate'
import { createApplication } from '../server/app.js'

test('Word and isolated H5 preview, selectable comments and replies through the canvas sidebar', async ({ browser }) => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'nono-preview-comments-'))
  const app = createApplication({ dataDir: directory })
  app.server.listen(0, '127.0.0.1')
  await once(app.server, 'listening')
  const origin = 'http://127.0.0.1:' + app.server.address().port
  const context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] })
  try {
    const page = await context.newPage()
    const session = await context.request.post(origin + '/api/setup', { data: { username: 'owner', password: 'preview-test-password', name: '设计师' } })
    expect(session.ok()).toBe(true)
    const canvasId = (await session.json()).canvases[0].id
    const upload = async (name, buffer) => {
      const response = await context.request.post(origin + '/api/files', { multipart: { name, file: { name, mimeType: 'application/octet-stream', buffer } } })
      expect(response.status()).toBe(201)
    }
    const xml = '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>设计文档</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>表格正文</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>'
    await upload('方案.docx', Buffer.from(zipSync({ 'word/document.xml': strToU8(xml) })))
    await upload('设计.html', Buffer.from('<html><head><style>h1{color:blue}</style></head><body><h1>交互方案</h1><script>document.body.textContent="执行了脚本"</script><img src="/unexpected-preview-request"></body></html>'))
    const requests = []
    page.on('request', request => { if (request.url().includes('unexpected-preview-request')) requests.push(request.url()) })
    await page.goto(origin + '/#/assets')
    await page.getByText('方案.docx', { exact: true }).click()
    await expect(page.getByRole('article', { name: '方案.docx 正文' })).toContainText('设计文档')
    await expect(page.getByRole('cell', { name: '表格正文' })).toBeVisible()
    await page.getByRole('button', { name: '关闭文件预览' }).click()
    await page.getByText('设计.html', { exact: true }).click()
    const frame = page.frameLocator('iframe[title="设计.html"]')
    await expect(frame.getByRole('heading', { name: '交互方案' })).toHaveCSS('color', 'rgb(0, 0, 255)')
    await expect(frame.getByText('执行了脚本')).toHaveCount(0)
    expect(requests).toEqual([])
    await page.getByRole('button', { name: '关闭文件预览' }).click()
    await page.goto(origin + '/#/c/' + canvasId)
    await page.evaluate(() => navigator.clipboard.writeText('可以选中并复制的评论'))
    await page.getByRole('textbox', { name: '给整张画布留言…' }).press('Control+V')
    await page.getByRole('button', { name: '发表评论' }).click()
    const comment = page.locator('.pin-item').filter({ hasText: '可以选中并复制的评论' })
    await expect(comment.locator('p')).toHaveCSS('user-select', 'text')
    await expect(page.locator('.pin-dot')).toHaveCount(0)
    await comment.getByRole('button', { name: '讨论（1）' }).click()
    await comment.getByRole('textbox', { name: '回复评论…' }).press('Control+V')
    await comment.getByRole('button', { name: '发送', exact: true }).click()
    await expect(comment.getByRole('button', { name: '收起' })).toBeVisible()
    await expect(comment.locator('p')).toHaveCount(2)
    const state = await (await context.request.get(origin + '/api/state')).json()
    expect(state.comments[0].thread.map(reply => reply.text)).toEqual(['可以选中并复制的评论', '可以选中并复制的评论'])
  } finally {
    await context.close()
    await app.close()
    rmSync(directory, { recursive: true, force: true })
  }
})
