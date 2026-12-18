import { expect, test, type Page } from '@playwright/test'
import { closeApps, launchApp } from './helpers'

test.afterEach(closeApps)

const canvasOf = (page: Page) => page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')

async function createText(page: Page, value: string, commit = true): Promise<void> {
  await page.locator('.bottom-view-bar').getByTestId('mold-text').click()
  await canvasOf(page).click({ position: { x: 320, y: 230 } })
  const editor = page.getByTestId('inline-text-editor')
  await editor.fill(value)
  if (commit) {
    await editor.press('Enter')
    await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  }
}

async function selectOnlyText(page: Page): Promise<void> {
  await page.locator('[data-ketcher-editor]:visible [data-text-id]').first().click()
}

async function openTextMenu(page: Page): Promise<void> {
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: /^文本/ }).click()
}

test('文本命令在无目标时禁用，原生菜单触发时提示所需编辑状态', async () => {
  const { app, page } = await launchApp()
  await openTextMenu(page)
  const list = page.locator('.menu-command-list')
  for (const id of ['text.bold', 'text.italic', 'text.alignJustify', 'text.symbols']) {
    await expect(list.locator(`[data-command-id="${id}"]`), id).toBeDisabled()
  }
  await expect(list.locator('[data-command-id="text.format"]')).toBeEnabled()
  await page.keyboard.press('Escape')
  if (app) {
    // Windows 原生菜单项本身不会随选区禁用；触发后必须明确提示，而不是静默无动作。
    await app.evaluate(({ Menu, BrowserWindow }) => {
      const item = Menu.getApplicationMenu()!.getMenuItemById('text-bold')!
      item.click(item, BrowserWindow.getAllWindows()[0], {})
    })
    await expect(page.getByRole('alert').filter({ hasText: '先进入文本编辑' })).toBeVisible()
    await expect(page.getByRole('alert').filter({ hasText: '文档操作失败' })).toHaveCount(0)
    expect(await page.evaluate(() => window.ketcher!.editor.struct().texts.size)).toBe(0)
  }
})

test('选中一个文字对象后文本菜单加粗按横框的同一目标处理', async () => {
  const { page } = await launchApp()
  await createText(page, 'Alpha Beta')
  await selectOnlyText(page)
  await openTextMenu(page)
  const bold = page.locator('.menu-command-list [data-command-id="text.bold"]')
  await expect(bold).toBeEnabled()
  await bold.click()
  const editor = page.getByTestId('inline-text-editor')
  await expect(editor.locator('b, strong')).toHaveText('Alpha Beta')
  await page.screenshot({ path: test.info().outputPath(`text-menu-bold-${test.info().project.name}.png`) })
  await editor.press('Enter')
  await expect(page.getByRole('alert').filter({ hasText: '文档操作失败' })).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().texts.size)).toBe(1)
  await page.screenshot({ path: test.info().outputPath(`text-menu-bold-committed-${test.info().project.name}.png`) })
})

test('文字与原子混合选区时文本格式命令禁用', async () => {
  const { page } = await launchApp()
  await createText(page, 'Alpha Beta')
  await page.locator('.right-element-panel').getByTestId('mold-atom-O').click()
  await canvasOf(page).click({ position: { x: 620, y: 420 } })
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  const ids = await page.evaluate(() => ({
    atom: [...window.ketcher!.editor.struct().atoms.keys()][0],
    text: [...window.ketcher!.editor.struct().texts.keys()][0],
  }))
  await page.evaluate(({ atom, text }) => window.ketcher!.editor.selection({ atoms: [atom], texts: [text] }), ids)
  await openTextMenu(page)
  await expect(page.locator('.menu-command-list [data-command-id="text.bold"]')).toBeDisabled()
  await expect(page.locator('.menu-command-list [data-command-id="text.alignLeft"]')).toBeDisabled()
  await page.keyboard.press('Escape')
})

test('固定与浮动横框一次点击只出现一个符号面板，插入一次并作用于选区', async () => {
  const { page } = await launchApp()
  await page.getByTestId('mold-overflow').click()
  await page.locator('.more-commands').getByRole('button', { name: '固定到常用：字体与排列', exact: true }).click()
  await createText(page, 'Alpha Beta', false)
  const editor = page.getByTestId('inline-text-editor')
  await editor.press('Home')
  await editor.press('Control+Shift+ArrowRight')
  const inline = page.locator('[data-variant="inline"]')
  const floating = page.locator('[data-variant="float"]')
  const panel = page.getByTestId('symbol-panel')

  // 顶栏点击：面板只出现一个，且只挂在浮动横框上。
  await inline.getByRole('button', { name: '符号', exact: true }).click()
  await expect(panel).toHaveCount(1)
  await expect(panel).toBeVisible()
  await expect(page.locator('[data-variant="inline"] [data-testid="symbol-panel"]')).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath(`symbol-panel-single-${test.info().project.name}.png`) })

  // 选一个符号：只插入一次，替换原选区，Beta 保留。
  await panel.locator('[data-symbol="±"]').click()
  const text = await editor.innerText()
  expect(text.match(/±/g)).toHaveLength(1)
  expect(text).not.toContain('Alpha')
  expect(text).toContain('Beta')

  // 顶栏再点关闭；浮动横框点开、再点关闭；两个入口共享同一个面板。
  await inline.getByRole('button', { name: '符号', exact: true }).click()
  await expect(panel).toHaveCount(0)
  await floating.getByRole('button', { name: '符号', exact: true }).click()
  await expect(panel).toHaveCount(1)
  await floating.getByRole('button', { name: '符号', exact: true }).click()
  await expect(panel).toHaveCount(0)

  // 文本菜单入口也只开一个面板。
  await openTextMenu(page)
  await page.locator('.menu-command-list [data-command-id="text.symbols"]').click()
  await expect(panel).toHaveCount(1)

  // 切稿再回来：面板不复制、不残留。
  await page.getByTestId('new-document-tab').click()
  await expect(page.locator('[data-testid^="document-tab-"]')).toHaveCount(2)
  await expect(panel).toHaveCount(0)
})

test('结束行内编辑会收起符号面板，保留文字横框且无页面异常', async () => {
  const { page } = await launchApp()
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const panel = page.getByTestId('symbol-panel')
  const editor = page.getByTestId('inline-text-editor')

  // 从更多功能打开浮动横框，输入 Alpha 后打开符号面板。
  await page.getByTestId('mold-overflow').click()
  await page.locator('.more-commands [data-command-id="text.format"]').click()
  const floating = page.locator('[data-variant="float"]')
  await expect(floating).toBeVisible()
  await page.locator('.bottom-view-bar').getByTestId('mold-text').click()
  await canvasOf(page).click({ position: { x: 320, y: 230 } })
  await editor.fill('Alpha')
  await floating.getByRole('button', { name: '符号', exact: true }).click()
  await expect(panel).toHaveCount(1)
  await editor.press('Enter')
  // 编辑结束后面板收起，横框保留，符号按钮禁用，页面无异常。
  await expect(editor).toHaveCount(0)
  await expect(panel).toHaveCount(0)
  await expect(floating).toBeVisible()
  await expect(floating.getByRole('button', { name: '符号', exact: true })).toBeDisabled()
  expect(errors).toEqual([])

  // Esc 结束编辑同样收起面板。
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await page.locator('[data-ketcher-editor]:visible [data-text-id]').first().click()
  await floating.getByRole('button', { name: '加粗', exact: true }).click()
  await expect(editor).toBeVisible()
  await floating.getByRole('button', { name: '符号', exact: true }).click()
  await expect(panel).toHaveCount(1)
  await editor.press('Escape')
  await expect(editor).toHaveCount(0)
  await expect(panel).toHaveCount(0)

  // 重新编辑后只选中一个字符，点 ± 只替换该字符一次。
  await page.locator('[data-ketcher-editor]:visible [data-text-id]').first().dblclick()
  await expect(editor).toBeVisible()
  await editor.press('Home')
  await editor.press('Shift+ArrowRight')
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe('A')
  await floating.getByRole('button', { name: '符号', exact: true }).click()
  await page.getByTestId('symbol-panel').locator('[data-symbol="±"]').click()
  const value = await editor.innerText()
  expect(value.match(/±/g)).toHaveLength(1)
  expect(value).not.toContain('Alpha')
  expect(value).toContain('lpha')
  await editor.press('Enter')

  // 切稿后原稿内容保持，面板不残留。
  await expect.poll(() => page.evaluate(() => [...window.ketcher!.editor.struct().texts.values()][0]?.content ?? '')).toContain('±')
  await page.getByTestId('new-document-tab').click()
  await expect(panel).toHaveCount(0)
  await page.locator('[data-testid^="document-tab-"]').first().click()
  await expect.poll(() => page.evaluate(() => [...window.ketcher!.editor.struct().texts.values()][0]?.content ?? '')).toContain('±')
  expect(errors).toEqual([])
})
