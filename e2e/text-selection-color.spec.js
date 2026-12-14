import { test, expect } from '@playwright/test'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createApplication } from '../server/app.js'

test('color applies to the selected characters and survives reopening the canvas', async ({ browser }) => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'nono-text-color-'))
  const app = createApplication({ dataDir: directory })
  app.server.listen(0, '127.0.0.1')
  await once(app.server, 'listening')
  const origin = 'http://127.0.0.1:' + app.server.address().port
  const context = await browser.newContext()
  try {
    const response = await context.request.post(origin + '/api/setup', {
      data: { username: 'owner', password: 'color-test-password', name: '设计师' },
    })
    const { canvases } = await response.json()
    const page = await context.newPage()
    await page.goto(origin + '/#/c/' + canvases[0].id)
    await expect(page.getByText('● 同步已连接')).toBeVisible()
    const bounds = await page.getByTestId('canvas').boundingBox()
    await page.getByRole('button', { name: /^文本/ }).click()
    await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
    const editing = page.getByTestId('canvas').locator('[contenteditable="true"]')
    await expect(editing).toBeFocused()
    await page.keyboard.insertText('前面选中后面')
    await expect(editing).toHaveText('前面选中后面')
    await editing.press('Escape')
    await expect(editing).toHaveCount(0)
    const textShape = page.getByTestId('canvas').getByText('前面选中后面', { exact: true })
    await textShape.dblclick()
    await expect(editing).toBeFocused()
    await editing.evaluate(element => {
      const node = element.querySelector('p').firstChild
      const range = document.createRange()
      range.setStart(node, 2)
      range.setEnd(node, 4)
      const selection = getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
    })
    await expect.poll(() => page.evaluate(() => getSelection().toString())).toBe('选中')
    const palette = page.getByRole('region', { name: '选中文字颜色' })
    const swatch = await palette.getByRole('button', { name: '红色' }).boundingBox()
    expect(swatch).toBeTruthy()
    await page.mouse.click(swatch.x + swatch.width / 2, swatch.y + swatch.height / 2)
    await expect(editing.locator('[data-lotus-text-color]')).toHaveText('选中')
    await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2 + 100)
    await expect.poll(() => app.rooms.get(canvases[0].id).getCurrentSnapshot().documents.some(({state}) =>
      state.typeName === 'shape' && JSON.stringify(state.props.richText).includes('lotusTextColor')
    )).toBe(true)
    await page.reload()
    const marked = page.getByTestId('canvas').locator('[data-lotus-text-color]')
    await expect(marked).toHaveText('选中')
    await expect(marked).toHaveCount(1)
    await expect(marked).toHaveCSS('color', 'rgb(198, 41, 50)')
    await expect(marked.locator('..')).toHaveText('前面选中后面')
  } finally {
    await context.close()
    await app.close()
    rmSync(directory, { recursive: true, force: true })
  }
})
