import { test, expect } from '@playwright/test'
import { once } from 'node:events'
import { mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import path from 'node:path'
import { createApplication } from '../server/app.js'

test('new account token, downloadable CLI and live concept-project updates', async ({ browser }) => {
  test.setTimeout(90000)
  const root = path.resolve('.test-data'); mkdirSync(root, { recursive: true })
  const directory = mkdtempSync(path.join(root, 'agent-browser-'))
  const app = createApplication({ dataDir: path.join(directory, 'data') })
  app.server.listen(0, '127.0.0.1'); await once(app.server, 'listening')
  const url = 'http://127.0.0.1:' + app.server.address().port
  const context = await browser.newContext(), page = await context.newPage(), errors = []
  page.on('pageerror', error => errors.push(error.message))
  try {
    await page.goto(url)
    await page.getByLabel('账号', { exact: true }).fill('agent-owner')
    await page.getByLabel('密码', { exact: true }).fill('agent-browser-password')
    await page.getByLabel('昵称', { exact: true }).fill('设计验证')
    await page.getByRole('button', { name: '创建管理员账号' }).click()
    const tokenField = page.getByLabel('新的个人 Token', { exact: true })
    await expect(tokenField).toHaveValue(/^nono_/)
    const token = await tokenField.inputValue()
    await page.getByRole('button', { name: '已保存，隐藏' }).click()
    await expect(tokenField).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'CLI 使用说明' })).toHaveAttribute('href', '/agent-guide.md')
    expect((await context.request.get(url + '/agent-guide.md')).status()).toBe(200)
    expect((await context.request.get(url + '/downloads/nonomonster-cli.tgz')).status()).toBe(200)
    await page.screenshot({ path: '../outputs/agent-access-check.png', fullPage: true })
    const cli = async (...args) => JSON.parse((await promisify(execFile)(process.execPath, ['cli/index.js', ...args, '--json'], { cwd: process.cwd(), env: { ...process.env, NONOMONSTER_SERVER: url, NONOMONSTER_TOKEN: token, NONOMONSTER_CONFIG: path.join(directory, 'config.json') }, windowsHide: true, maxBuffer: 4 * 1024 * 1024 })).stdout)
    const created = await cli('canvas', 'create', '--title', '呼吸灯概念设计')
    await page.goto(created.canvasUrl)
    await expect(page.getByText('● 同步已连接')).toBeVisible()
    const source = path.resolve('examples/breathing-lamp/nono.project.json')
    await cli('project', 'push', source, '--root', '..', '--canvas', created.canvasId)
    await expect(page.locator('.fc-info b', { hasText: 'WiFi 无线状态灯方案 V1.0' })).toBeAttached()
    await page.getByRole('button', { name: '查看全图', exact: true }).click()
    await expect(page.locator('.fc-info b', { hasText: 'WiFi 无线状态灯方案 V1.0' })).toBeVisible()
    await expect.poll(() => page.locator('img.tl-image').evaluateAll(images => images.filter(i => i.complete && i.naturalWidth > 0).length)).toBe(4)
    const changed = JSON.parse(readFileSync(source, 'utf8'))
    for (const item of changed.items) if (item.path) item.path = path.resolve(path.dirname(source), item.path)
    changed.items[0].body = 'AI 已同步更新：继续细化纯灯光概念。'
    const updated = path.join(directory, 'nono.project.json'); writeFileSync(updated, JSON.stringify(changed))
    await cli('project', 'push', updated, '--root', '..', '--canvas', created.canvasId)
    await expect(page.getByTestId('canvas').getByText('AI 已同步更新：继续细化纯灯光概念。', { exact: true })).toBeVisible()
    await page.screenshot({ path: '../outputs/agent-canvas-check.png', fullPage: true })
    const scene = await cli('canvas', 'inspect', created.canvasId)
    const image = scene.elements.find(e => e.type === 'image')
    const operations = path.join(directory, 'changes.json')
    writeFileSync(operations, JSON.stringify({ baseClock: scene.clock, operations: [{ op: 'removeShape', shapeId: image.id }] }))
    await cli('canvas', 'apply', created.canvasId, '--file', operations)
    await expect.poll(() => page.locator('img.tl-image').count()).toBe(3)
    expect(errors).toEqual([])
  } finally { await context.close(); await app.close(); expect(directory.startsWith(root + path.sep)).toBeTruthy(); rmSync(directory, { recursive: true, force: true }) }
})
