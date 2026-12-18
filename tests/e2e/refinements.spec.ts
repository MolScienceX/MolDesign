import { mkdir, readFile, rm } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type ElectronApplication } from '@playwright/test'
import { _electron as electron } from 'playwright'
import { strFromU8, unzipSync } from 'fflate'

const testDirectory = path.resolve('test-results', 'refinements')
const apps: ElectronApplication[] = []

async function launch() {
  delete process.env.ELECTRON_RENDERER_URL
  const executablePath = process.env.MOLDESIGN_EXECUTABLE
  const app = await electron.launch({
    ...(executablePath ? { executablePath } : { args: ['dist-test'], cwd: process.cwd() }),
    env: {
      ...process.env,
      MOLDESIGN_USER_DATA_DIR: path.join(testDirectory, 'user-data'),
      MOLDESIGN_DIALOG_BACKEND: 'electron',
    },
  })
  apps.push(app)
  const page = await app.firstWindow()
  await page.waitForFunction(() => Boolean(window.ketcher), undefined, { timeout: 45_000 })
  return { app, page }
}

test.beforeEach(async () => {
  await rm(testDirectory, { recursive: true, force: true })
  await mkdir(testDirectory, { recursive: true })
})

test.afterEach(async () => {
  await Promise.all(apps.splice(0).map(async (app) => {
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false })
    }).catch(() => undefined)
    await app.close().catch(() => undefined)
  }))
})

test.afterAll(async () => {
  await rm(testDirectory, { recursive: true, force: true })
})

test('supports the vertical menu, basic properties and 2D perspective', async () => {
  const { app, page } = await launch()
  await page.evaluate(() => window.ketcher!.setMolecule('C1=CC=CC=C1'))
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await expect(page.locator('.menu-primary')).toContainText('文件')
  await expect(page.locator('.menu-primary')).toContainText('结构')
  await page.locator('.menu-primary').getByRole('button', { name: '文件' }).click()
  await expect(page.locator('.menu-command-list')).toContainText('转化')
  await expect(page.locator('.menu-command-list')).toContainText('保存')
  await page.keyboard.press('Escape')

  const nextWindow = app.waitForEvent('window')
  await page.getByRole('button', { name: '基本属性', exact: true }).click()
  const result = await nextWindow
  await expect(result.getByTestId('properties-native-title')).toHaveText('基本属性')
  const properties = result.getByTestId('properties-native-result')
  await expect(properties).toContainText('C6 H6')
  await expect(properties).toContainText('78.1139982')
  await result.close()

  await page.evaluate(() => window.ketcher!.editor.selection('all'))
  await page.getByRole('button', { name: '结构透视', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '结构透视' })).toBeVisible()
  await page.getByRole('slider', { name: 'X轴倾斜' }).evaluate((element) => {
    const input = element as HTMLInputElement
    input.value = '25'
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await page.getByRole('button', { name: '完成', exact: true }).click()
})

test('exports user glow and ring fill while excluding the editor selection color', async () => {
  const { app, page } = await launch()
  await page.evaluate(async () => {
    await window.ketcher!.setMolecule('C1=CC=CC=C1')
    window.ketcher!.editor.selection('all')
  })
  await page.getByRole('button', { name: '颜色', exact: true }).click()
  await page.getByRole('button', { name: '区域高亮', exact: true }).click()
  await page.getByRole('button', { name: '应用颜色', exact: true }).click()
  await expect(page.locator('.mold-visual-glow').first()).toBeVisible()

  await page.getByRole('button', { name: '颜色', exact: true }).click()
  await page.getByRole('button', { name: '填充环', exact: true }).click()
  await page.getByRole('button', { name: '应用颜色', exact: true }).click()
  await expect(page.locator('.mold-ring-fill')).toHaveCount(1)

  const moldPath = path.join(testDirectory, 'ring.mold')
  await app.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: target, filterIndex: 1 })
  }, moldPath)
  await app.evaluate(({ Menu, BrowserWindow }) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById('save')
    item?.click(item, BrowserWindow.getAllWindows()[0], {})
  })
  await expect(page).toHaveTitle('ring.mold - 分子设计（MolDesign）')
  const archive = unzipSync(await readFile(moldPath))
  const styling = JSON.parse(strFromU8(archive['styling.json'])) as { highlights: Array<{ kind?: string }> }
  expect(styling.highlights.map((highlight) => highlight.kind)).toEqual(['glow', 'ring'])
  const preview = strFromU8(archive['previews/preview.svg'])
  expect(preview).not.toContain('#57ff8f')
  expect(preview).toContain('mold-visual-glow')
  expect(preview).toContain('mold-ring-fill')

  await app.evaluate(({ dialog }, target) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [target] })
  }, moldPath)
  await app.evaluate(({ Menu, BrowserWindow }) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById('open')
    item?.click(item, BrowserWindow.getAllWindows()[0], {})
  })
  await expect(page.locator('.mold-ring-fill')).toHaveCount(1)
  await expect(page.locator('.mold-visual-glow').first()).toBeVisible()
})

test('supports context-sensitive Chinese menus and selected SMILES copy', async () => {
  const { page } = await launch()
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  await canvas.click({ position: { x: 40, y: 40 }, button: 'right' })
  await expect(page.locator('.context-menu')).toContainText('转化（SMILES / InChI）')
  await expect(page.locator('.context-menu')).toContainText('全选')
  await page.keyboard.press('Escape')

  await page.evaluate(async () => {
    await window.ketcher!.setMolecule('C1=CC=CC=C1')
    window.ketcher!.editor.selection('all')
  })
  await page.locator('[data-atom-id="0"]').click({ button: 'right', force: true })
  await expect(page.locator('.context-menu')).toContainText('原子属性…')
  await expect(page.locator('.react-contexify')).toHaveCount(0)
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('menuitem', { name: /^复制为/ })).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('menuitem', { name: '复制（应用内）', exact: false })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('menuitem', { name: '复制为 SMILES', exact: true })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.desktopApi.readTextClipboard())).toBe('C1C=CC=CC=1')
})

test('opens the text context menu and applies text formatting', async () => {
  const { page } = await launch()
  await page.locator('.bottom-view-bar').getByTestId('mold-text').click()
  await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').click({ position: { x: 320, y: 220 } })
  await page.getByTestId('inline-text-editor').fill('测试文字')
  await page.getByTestId('inline-text-editor').press('Enter')
  const text = page.locator('[data-ketcher-editor]:visible [data-text-id]').first()
  await text.click({ button: 'right', force: true })
  await expect(page.locator('.context-menu')).toContainText('编辑文字…')
  await page.keyboard.press('Escape')

  await text.dblclick({ force: true })
  const textEditor = page.getByTestId('inline-text-editor')
  await textEditor.click()
  await page.keyboard.press('Control+A')
  await page.locator('.text-format-tools').getByRole('button', { name: '加粗', exact: true }).click()
  await expect.poll(() => textEditor.innerHTML()).toMatch(/<(b|strong)[ >]/)
  await textEditor.click()
  await page.keyboard.press('Control+A')
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: /文本/ }).click()
  await page.locator('.menu-command-list').getByRole('button', { name: /^字体与排列/ }).click()
  await page.locator('.menu-command-list').getByRole('button', { name: '居中', exact: true }).click()
  await expect.poll(() => textEditor.innerHTML()).toContain('text-align: center')
  await textEditor.press('Enter')
})

test('opens atom and bond property dialogs from the context menu', async () => {
  const { page } = await launch()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await page.locator('[data-atom-id="0"]').click({ button: 'right', force: true })
  await page.getByRole('menuitem', { name: '原子属性…', exact: true }).click()
  await expect(page.getByRole('dialog').filter({ hasText: '原子属性' })).toBeVisible()
  await page.getByRole('dialog').filter({ hasText: '原子属性' }).getByRole('button').last().click()

  await page.locator('[data-bondid="0"]').click({ button: 'right', force: true })
  await page.getByRole('menuitem', { name: '键属性…', exact: true }).click()
  await expect(page.getByRole('dialog').filter({ hasText: '化学键属性' })).toBeVisible()
  await page.getByRole('dialog').filter({ hasText: '化学键属性' }).getByRole('button').last().click()
})

test('copies selected MOL and reaction RXN data through context submenus', async () => {
  const { page } = await launch()
  await page.evaluate(async () => {
    await window.ketcher!.setMolecule('CCO')
    window.ketcher!.editor.selection('all')
  })
  for (const [name, marker] of [['复制为 MOL V3000', 'V3000'], ['复制为 MOL V2000', 'V2000']] as const) {
    await page.locator('[data-atom-id="0"]').click({ button: 'right', force: true })
    await page.getByRole('menuitem', { name: /^复制为/ }).click()
    await page.getByRole('menuitem', { name, exact: true }).click()
    await expect.poll(() => page.evaluate(() => window.desktopApi.readTextClipboard())).toContain(marker)
  }
  await page.evaluate(async () => {
    await window.ketcher!.setMolecule('CCO>>CC=O')
    window.ketcher!.editor.selection('all')
  })
  await page.locator('[data-atom-id="0"]').click({ button: 'right', force: true })
  await page.getByRole('menuitem', { name: /^复制为/ }).click()
  await page.getByRole('menuitem', { name: '复制为 RXN V3000', exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.desktopApi.readTextClipboard())).toContain('$RXN')
  expect(await page.evaluate(() => window.desktopApi.readTextClipboard())).toContain('V3000')
})

test('duplicates a structure with internal copy and paste', async () => {
  const { app, page } = await launch()
  await page.evaluate(async () => {
    await window.ketcher!.setMolecule('CCO')
    window.ketcher!.editor.selection('all')
  })
  await page.locator('.command-zones').getByRole('button', { name: '复制', exact: true }).click({ delay: 550 })
  await page.locator('.toolbar-dropdown').getByRole('button', { name: '复制 Ctrl+C', exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.desktopApi.readKetClipboard().catch(() => ''))).toContain('mol0')
  await app.evaluate(({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents
    contents.sendInputEvent({ type: 'keyDown', keyCode: 'Control', modifiers: ['control'] })
    contents.sendInputEvent({ type: 'keyDown', keyCode: 'V', modifiers: ['control'] })
    contents.sendInputEvent({ type: 'keyUp', keyCode: 'V' })
    contents.sendInputEvent({ type: 'keyUp', keyCode: 'Control' })
  })
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(6)
})

test('saves, loads and applies a default style preset to new documents', async () => {
  const { page } = await launch()
  await page.getByTestId('mold-app-settings').click()
  await page.getByRole('spinbutton', { name: '键长', exact: true }).fill('1.7')
  await page.getByRole('textbox', { name: '新预设名称' }).fill('实验预设')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await page.getByRole('spinbutton', { name: '键长', exact: true }).fill('1.4')
  await page.getByRole('combobox', { name: '选择预设' }).selectOption({ label: '实验预设' })
  await page.getByRole('button', { name: '载入', exact: true }).click()
  await expect(page.getByRole('spinbutton', { name: '键长', exact: true })).toHaveValue('1.7')
  await page.getByRole('button', { name: '设为默认', exact: true }).click()
  await page.getByTestId('apply-settings').click()
  await page.getByTestId('new-document-tab').click()
  await expect(page.locator('.document-tab')).toHaveCount(2)
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.options().bondLength)).toBe(1.7)
})
