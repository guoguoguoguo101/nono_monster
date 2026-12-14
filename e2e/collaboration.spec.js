import { test, expect } from '@playwright/test'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import { createApplication } from '../server/app.js'

let application, url, dataDir
const testRoot = path.resolve('.test-data')
test.beforeAll(async () => {
  mkdirSync(testRoot, { recursive: true })
  dataDir = mkdtempSync(path.join(testRoot, 'browser-'))
  application = createApplication({ dataDir })
  application.server.listen(0, '127.0.0.1'); await once(application.server, 'listening')
  url = `http://127.0.0.1:${application.server.address().port}`
})
test.afterAll(async () => {
  await application.close()
  expect(dataDir.startsWith(testRoot + path.sep)).toBeTruthy()
  rmSync(dataDir, { recursive: true, force: true })
})

test('two independent accounts share the canvas, chat, files and comments', async ({ browser }) => {
  const adminContext = await browser.newContext(), memberContext = await browser.newContext()
  const admin = await adminContext.newPage(), member = await memberContext.newPage()
  const errors = []
  for (const page of [admin, member]) page.on('pageerror', error => { errors.push(error.message); console.error('Browser error:', error.stack) })
  for (const page of [admin, member]) page.on('console', message => { if (message.type() === 'error') console.error('Browser console:', message.text()) })
  try {
    await admin.goto(url)
    await expect(admin.getByRole('heading', { name: /^创建你的/ })).toBeVisible()
    await admin.getByLabel('账号', { exact: true }).fill('owner')
    await admin.getByLabel('密码', { exact: true }).fill('browser-password')
    await admin.getByLabel('昵称', { exact: true }).fill('小荷')
    await admin.getByRole('button', { name: '创建管理员账号' }).click()
    await expect(admin.getByLabel('新的个人 Token', { exact: true })).toHaveValue(/^nono_/)
    await admin.goto(url + '/#/')
    await expect(admin.getByRole('heading', { name: '项目', exact: true })).toBeVisible()
    const invitation = await (await adminContext.request.get(url + '/api/invite')).json()
    await member.goto(url + '/#/join/' + invitation.code)
    await member.getByLabel('账号', { exact: true }).fill('designer')
    await member.getByLabel('密码', { exact: true }).fill('member-password')
    await member.getByLabel('昵称', { exact: true }).fill('小池')
    await member.getByRole('button', { name: '注册并加入' }).click()
    await expect(member.getByLabel('新的个人 Token', { exact: true })).toHaveValue(/^nono_/)
    await member.goto(url + '/#/')
    await expect(member.getByRole('heading', { name: '项目', exact: true })).toBeVisible()

    await admin.getByRole('button', { name: '新建项目', exact: true }).first().click()
    await admin.getByLabel('项目名称', { exact: true }).fill('联调画布')
    await admin.getByRole('button', { name: '创建并打开' }).click()
    await expect(admin.getByText('● 同步已连接')).toBeVisible()
    await expect(admin.locator('.tl-canvas')).toBeVisible()
    await member.goto(admin.url())
    await expect(member.getByText('● 同步已连接')).toBeVisible()
    const canvasId = new URL(admin.url()).hash.split('/').at(-1)

    await admin.keyboard.press('r')
    const board = await admin.locator('.board').boundingBox()
    await admin.mouse.move(board.x + 180, board.y + 200)
    await admin.mouse.down(); await admin.mouse.move(board.x + 350, board.y + 340, { steps: 8 }); await admin.mouse.up()
    await expect.poll(() => application.rooms.get(canvasId).getCurrentSnapshot().documents.filter(d => d.state.typeName === 'shape').length).toBe(1)
    await expect(member.locator('.tl-shape')).toHaveCount(1)
    await member.reload()
    await expect(member.getByText('● 同步已连接')).toBeVisible()
    await expect(member.locator('.tl-shape')).toHaveCount(1)

    await admin.getByRole('button', { name: '评论', exact: true }).first().click()
    await admin.mouse.click(board.x + 420, board.y + 260)
    await admin.getByPlaceholder('写下你的想法…').fill('这块区域留给主视觉')
    await admin.getByRole('button', { name: '发送', exact: true }).click()
    await expect(member.locator('.pin-dot')).toHaveCount(1)
    await member.locator('.pin-dot').click()
    await expect(member.locator('.pin-thread').getByText('这块区域留给主视觉', { exact: true })).toBeVisible()
    await member.getByPlaceholder('回复…').fill('收到，我来调整')
    await member.getByRole('button', { name: '发送', exact: true }).click()
    await expect(admin.locator('.pin-thread').getByText('收到，我来调整', { exact: true })).toBeVisible()

    await admin.getByRole('button', { name: '讨论', exact: true }).click()
    await member.getByRole('button', { name: '讨论', exact: true }).click()
    await admin.locator('.chat-compose textarea').fill('服务器已经保存好啦')
    await admin.locator('.chat-compose textarea').press('Enter')
    await expect(member.getByText('服务器已经保存好啦', { exact: true })).toBeVisible()

    const chooser = admin.waitForEvent('filechooser')
    await admin.getByRole('button', { name: '上传', exact: true }).click()
    const fileChooser = await chooser
    await fileChooser.setFiles({ name: '联调说明.txt', mimeType: 'text/plain', buffer: Buffer.from('上传的文件保存在服务器磁盘') })
    await expect(admin.locator('.fc-info b', { hasText: '联调说明.txt' })).toBeVisible()
    await expect(member.locator('.fc-info b', { hasText: '联调说明.txt' })).toBeVisible()
    await member.locator('.fc-info button').click()
    await expect(member.locator('.pv-name')).toHaveValue('联调说明.txt')
    const downloadEvent = member.waitForEvent('download')
    await member.getByRole('button', { name: '下载', exact: true }).click()
    const downloaded = await downloadEvent
    expect(downloaded.suggestedFilename()).toBe('联调说明.txt')
    await member.locator('.pv-head .icon-btn').click()
    const imageChooser = admin.waitForEvent('filechooser')
    await admin.getByRole('button', { name: '上传', exact: true }).click()
    const pixel = await sharp({ create: { width: 1, height: 1, channels: 3, background: '#5577bb' } }).png().toBuffer()
    await (await imageChooser).setFiles({ name: 'pixel.png', mimeType: 'image/png', buffer: pixel })
    await expect.poll(() => member.locator('img.tl-image').evaluateAll(images => images.some(image => image.complete && image.naturalWidth > 0))).toBe(true)
    await expect.poll(() => application.repo.get('canvases', canvasId).thumbAt, { timeout: 25000 }).toBeTruthy()
    const thumb = await memberContext.request.get(url + `/api/canvases/${canvasId}/thumbnail`)
    expect(thumb.status()).toBe(200)
    expect(thumb.headers()['content-type']).toContain('image/jpeg')
    await admin.screenshot({ path: '../outputs/backend-canvas-check.png', fullPage: true })

    await member.goto(url + '/#/members')
    await expect(member.getByRole('button', { name: '重置', exact: true })).toHaveCount(0)
    await member.getByRole('button', { name: '退出登录' }).click()
    await expect(member.getByRole('heading', { name: /^回到/ })).toBeVisible()
    expect(errors).toEqual([])
  } finally { await adminContext.close(); await memberContext.close() }
})
