// 人工项：WPS 个人版、125%/150% 系统缩放的目验、真实鼠标悬浮视觉和复杂 Office 样本。
// Word/PowerPoint 的 OLE、完整样式和比例由 office.spec.ts 覆盖，本文件负责 30 项建议的桌面回归。
import { mkdir, readFile, rm } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type ElectronApplication } from '@playwright/test'
import { _electron as electron } from 'playwright'
import { strFromU8, unzipSync } from 'fflate'

const testDirectory = path.resolve('test-results', 'regression-30')
let app: ElectronApplication

async function launch() {
  delete process.env.ELECTRON_RENDERER_URL
  const executablePath = process.env.MOLDESIGN_EXECUTABLE
  app = await electron.launch({
    ...(executablePath ? { executablePath } : { args: ['dist-test'], cwd: process.cwd() }),
    env: {
      ...process.env,
      MOLDESIGN_USER_DATA_DIR: path.join(testDirectory, 'user-data'),
      MOLDESIGN_DIALOG_BACKEND: 'electron',
    },
  })
  const page = await app.firstWindow()
  await page.waitForFunction(() => Boolean(window.ketcher), undefined, { timeout: 45_000 })
  return page
}

test.beforeEach(async () => {
  await rm(testDirectory, { recursive: true, force: true })
  await mkdir(testDirectory, { recursive: true })
})

test.afterEach(async () => {
  if (!app) return
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false })
  }).catch(() => undefined)
  await app.close()
})

test('R01-R16：图标、工具、网格、套索、ABS、括号和加粗键', async () => {
  const page = await launch()
  const left = page.locator('.left-tool-panel')
  const grid = left.locator('.tool-grid').first()
  expect(await grid.evaluate((node) => getComputedStyle(node).gridTemplateColumns)).not.toBe('none')
  for (const button of await left.locator('.tool-grid button').all()) {
    expect(await button.evaluate((node) => getComputedStyle(node).justifyContent)).toBe('center')
  }
  await left.getByTestId('mold-bond-up').click()
  await expect(left.getByTestId('mold-bond-up')).toHaveClass(/tool-active/)
  await expect(left.locator('.tool-active')).toHaveCount(1)
  await left.getByTestId('mold-charge-plus').click()
  await expect(left.getByTestId('mold-charge-plus')).toHaveClass(/tool-active/)
  await expect(left.getByTestId('mold-bond-up')).not.toHaveClass(/tool-active/)
  await left.getByTestId('mold-shape-line').click()
  await expect(left.getByTestId('mold-shape-line')).toHaveClass(/tool-active/)
  await page.locator('.bottom-view-bar').getByTestId('mold-select-lasso').click()
  await expect(page.locator('.bottom-view-bar').getByTestId('mold-select-lasso')).toHaveClass(/tool-active/)
  await page.keyboard.press('Escape')
  await expect(page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle')).toHaveClass(/tool-active/)

  await page.evaluate(() => window.ketcher!.setMolecule('C[C@H](N)O'))
  await expect(page.getByText('ABS', { exact: true })).toHaveCount(0)
  await page.locator('.bottom-view-bar').getByTestId('mold-grid-toggle').click()
  const canvasRegion = page.locator('.canvas-region')
  const gridLayer = page.getByTestId('mold-grid')
  await expect(gridLayer).toBeVisible()
  expect(await gridLayer.evaluate((node) => getComputedStyle(node).pointerEvents)).toBe('none')
  expect(await canvasRegion.evaluate((node) => getComputedStyle(node, '::after').backgroundImage)).toBe('none')
  expect(await canvasRegion.evaluate((node) => getComputedStyle(node).isolation)).toBe('isolate')

  await left.getByTestId('mold-bracket-curly').click()
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const bounds = await canvas.boundingBox()
  await page.mouse.move(bounds!.x + 300, bounds!.y + 180)
  await page.mouse.down()
  await page.mouse.move(bounds!.x + 450, bounds!.y + 310, { steps: 5 })
  await page.mouse.up()
  await expect(page.locator('.bracket-path')).toHaveCount(2)
  await expect(page.getByText('S-Group Properties')).toHaveCount(0)
})

test('R17-R21：转化图标、菜单收回和置顶下拉', async () => {
  const page = await launch()
  expect(await page.getByRole('button', { name: '转化', exact: true }).locator('path').getAttribute('d')).toContain('a5 5')
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await expect(page.locator('.full-menu-popup')).toBeVisible()
  await page.locator('.shell-brand').click()
  await expect(page.locator('.full-menu-popup')).toHaveCount(0)

  await page.getByRole('button', { name: '保存（Ctrl+S）' }).click({ delay: 550 })
  const saveDropdown = page.locator('.toolbar-dropdown')
  await expect(saveDropdown).toContainText('另存为')
  expect(await saveDropdown.evaluate((node) => getComputedStyle(node).zIndex)).toBe('1600')
  await page.locator('.shell-brand').click()
  await page.getByRole('button', { name: '复制', exact: true }).click({ delay: 550 })
  await expect(page.locator('.toolbar-dropdown')).toContainText('复制为图片')
  expect(await page.locator('.toolbar-dropdown').evaluate((node) => getComputedStyle(node).zIndex)).toBe('1600')
  await page.getByRole('button', { name: '颜色', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '颜色' })).toBeVisible()
  expect(await page.getByRole('button', { name: '颜色', exact: true }).locator('svg circle').count()).toBeGreaterThan(2)
})

test('R22：不同原子和键独立上色并进入导出', async () => {
  const page = await launch()
  await page.evaluate(() => window.ketcher!.setMolecule('C1=CC=CC=C1'))
  for (const [index, color] of [[0, '#1A73E8'], [1, '#AE0B2A']] as const) {
    await page.evaluate((id) => window.ketcher!.editor.selection({ atoms: [id], bonds: [id] }), index)
    await page.getByRole('button', { name: '颜色', exact: true }).click()
    await page.getByRole('textbox', { name: '颜色十六进制' }).fill(color)
    await page.getByRole('button', { name: '应用颜色', exact: true }).click()
  }
  await expect.poll(() => page.locator('[data-atom-id="0"]').evaluate((node) => (node as HTMLElement).style.color)).toBe('rgb(26, 115, 232)')
  await expect.poll(() => page.locator('[data-atom-id="1"]').evaluate((node) => (node as HTMLElement).style.color)).toBe('rgb(174, 11, 42)')
  const target = path.join(testDirectory, 'colors.mold')
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath, filterIndex: 1 })
  }, target)
  await app.evaluate(({ Menu, BrowserWindow }) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById('save')
    item?.click(item, BrowserWindow.getAllWindows()[0], {})
  })
  await expect(page).toHaveTitle('colors.mold - 分子设计（MolDesign）')
  const preview = strFromU8(unzipSync(await readFile(target))['previews/preview.svg'])
  expect(preview).toContain('rgb(26, 115, 232)')
  expect(preview).toContain('rgb(174, 11, 42)')
})

test('R23-R27：行内文本、实时检查、二维透视和搜索占位', async () => {
  const page = await launch()
  await page.locator('.bottom-view-bar').getByTestId('mold-text').click()
  await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').click({ position: { x: 300, y: 220 } })
  const editor = page.getByTestId('inline-text-editor')
  await expect(editor).toBeVisible()
  await editor.fill('测试文本')
  await editor.evaluate((node) => {
    const range = document.createRange()
    range.selectNodeContents(node)
    const selection = window.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
  })
  await page.getByRole('button', { name: '加粗', exact: true }).click()
  await editor.press('Enter')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().texts.size)).toBe(1)
  expect(await page.evaluate(() => JSON.parse([...window.ketcher!.editor.struct().texts.values()][0].content).root.children[0].children[0].format)).toBe(1)

  await page.evaluate(() => window.ketcher!.setMolecule('C(F)(F)(F)(F)(F)F'))
  await expect(page.getByRole('button', { name: '查看结构问题' })).toBeVisible({ timeout: 15_000 })
  await page.evaluate(async () => {
    await window.ketcher!.setMolecule('C1=CC=CC=C1')
    window.ketcher!.editor.selection('all')
  })
  const before = await page.evaluate(() => window.ketcher!.editor.struct().atoms.get(0)!.pp.y)
  await page.getByRole('button', { name: '结构透视', exact: true }).click()
  const slider = page.getByRole('slider', { name: 'X轴倾斜' })
  await slider.focus()
  await page.keyboard.press('ArrowRight')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.get(0)!.pp.y)).not.toBe(before)
  await page.getByRole('button', { name: '完成', exact: true }).click()
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: '结构' }).click()
  await page.locator('.menu-command-list').getByRole('button', { name: '搜索', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '搜索' })).toContainText('敬请期待')
})

test('R28-R29：冲顶标签与右键级联菜单', async () => {
  const page = await launch()
  const titlebar = await page.locator('.shell-titlebar').boundingBox()
  const tab = await page.locator('.document-tab.active').boundingBox()
  expect(tab!.y).toBe(titlebar!.y)
  expect(tab!.height).toBe(titlebar!.height)

  await page.evaluate(async () => {
    await window.ketcher!.setMolecule('C1=CC=CC=C1')
    window.ketcher!.editor.selection('all')
  })
  await page.locator('[data-atom-id="0"]').click({ button: 'right', force: true })
  const menu = page.getByTestId('context-menu')
  await expect(menu).toBeVisible()
  expect(await menu.evaluate((node) => getComputedStyle(node).overflow)).toBe('visible')
  await expect(menu.getByRole('menuitem', { name: '存储到模板库' })).toBeVisible()
  await menu.getByRole('menuitem', { name: '高亮' }).click()
  await expect(page.locator('.context-submenu [role="menuitem"]')).toHaveCount(8)
  await page.keyboard.press('Escape')
  await menu.getByRole('menuitem', { name: '变换' }).click()
  await expect(page.locator('.context-submenu')).toContainText('水平翻转')
  await expect(page.locator('.context-submenu')).toContainText('旋转选区')
  await page.keyboard.press('Escape')
  await menu.getByRole('menuitem', { name: '对齐' }).click()
  await expect(page.locator('.context-submenu')).toContainText('左对齐')
  await menu.getByRole('menuitem', { name: '存储到模板库' }).click()
  await expect(page.getByTestId('template-panel')).toBeVisible()
  if (await page.getByTestId('template-structure-panel').count() === 0) await page.getByTestId('template-group-custom').click()
  await expect(page.getByTitle(/插入我的模板/)).toBeVisible()
})

test('R30：普通 Ctrl+C 同时准备内部片段和 Office 数据', async () => {
  const page = await launch()
  await page.evaluate(async () => {
    await window.ketcher!.setMolecule('C1=CC=CC=C1')
    window.ketcher!.editor.selection('all')
  })
  await page.getByRole('button', { name: '颜色', exact: true }).click()
  await page.getByRole('button', { name: '填充环', exact: true }).click()
  await page.getByRole('button', { name: '应用颜色', exact: true }).click()
  const copyCount = await page.evaluate(() => window.desktopApi.officeCopyCount!())
  await app.evaluate(({ clipboard }) => clipboard.clear())
  await app.evaluate(({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents
    contents.sendInputEvent({ type: 'keyDown', keyCode: 'Control', modifiers: ['control'] })
    contents.sendInputEvent({ type: 'keyDown', keyCode: 'C', modifiers: ['control'] })
    contents.sendInputEvent({ type: 'keyUp', keyCode: 'C' })
    contents.sendInputEvent({ type: 'keyUp', keyCode: 'Control' })
  })
  await expect.poll(() => page.evaluate(() => window.desktopApi.officeCopyCount!()), { timeout: 30_000 }).toBe(copyCount + 1)
  await expect.poll(() => page.evaluate(() => window.desktopApi.inspectClipboard()).catch(() => []), { timeout: 30_000 }).toContain('KET')
  await expect.poll(() => page.evaluate(async () => {
    const ket = await window.desktopApi.readKetClipboard()
    try {
      return JSON.parse(ket.slice(ket.indexOf('{'))).mol0.atoms.length as number
    } catch {
      return 0
    }
  }), { timeout: 30_000 }).toBe(6)
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  await canvas.click({ position: { x: 540, y: 420 } })
  await page.keyboard.press('Control+V')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(12)
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))
  await expect.poll(() => page.locator('.mold-ring-fill').count()).toBe(2)
})
