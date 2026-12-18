import { mkdir, rm } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { _electron as electron } from 'playwright'

const testDirectory = path.resolve('test-results', 'issues-14x')
let app: ElectronApplication

async function launch(): Promise<Page> {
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

test('R7 left and bottom rectangle selectors stay fixed and synchronized', async () => {
  const page = await launch()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  const left = page.locator('.left-tool-panel').getByTestId('mold-select-rectangle')
  const bottom = page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle')
  await page.locator('.bottom-view-bar').getByTestId('mold-select-lasso').click()
  await left.click()
  await expect(left).toHaveClass(/tool-active/)
  await expect(bottom).toHaveClass(/tool-active/)
  expect(await page.evaluate(() => (window.ketcher!.editor as unknown as { tool: () => { constructor: { name: string } } }).tool().constructor.name)).toBe('SelectTool')
  await expect(page.locator('.select-mode-list')).toHaveCount(0)
  const atoms = await page.locator('[data-ketcher-editor]:visible [data-atom-id]').evaluateAll((nodes) => nodes.map((node) => {
    const rect = node.getBoundingClientRect()
    return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }
  }))
  await page.mouse.move(Math.min(...atoms.map((atom) => atom.left)) - 20, Math.min(...atoms.map((atom) => atom.top)) - 20)
  await page.mouse.down()
  await page.mouse.move(Math.max(...atoms.map((atom) => atom.right)) + 20, Math.max(...atoms.map((atom) => atom.bottom)) + 20, { steps: 6 })
  await page.mouse.up()
  expect(await page.evaluate(() => window.ketcher!.editor.selection()?.atoms?.length)).toBe(3)
})

test('R9/R10 standalone rotate button is removed while selection handles stay available', async () => {
  const page = await launch()
  await expect(page.locator('.left-tool-panel').getByTestId('mold-transform-rotate')).toHaveCount(0)
  await page.evaluate(async () => {
    await window.ketcher!.setMolecule('CCO')
    window.ketcher!.editor.selection('all')
  })
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(3)
  expect(await page.evaluate(() => typeof window.ketcher!.editor.rotateController.rerender)).toBe('function')
})
test('R28 flip commands guide empty selections and flip real coordinates once', async () => {
  const page = await launch()
  const runFlip = async () => {
    await page.getByRole('button', { name: '≡ 菜单' }).click()
    await page.locator('.menu-primary').getByRole('button', { name: /编辑/ }).click()
    await page.locator('.menu-command-list').getByRole('button', { name: '水平翻转', exact: true }).click()
  }
  await runFlip()
  await expect(page.getByRole('alert')).toContainText('请先框选要翻转的结构或对象')
  await expect(page.getByRole('alert')).not.toContainText('编辑器命令不可用')
  await page.evaluate(async () => {
    await window.ketcher!.setMolecule('CCO')
    window.ketcher!.editor.selection('all')
  })
  const before = await page.evaluate(() => [...window.ketcher!.editor.struct().atoms.values()].map((atom) => atom.pp.x))
  await runFlip()
  const after = await page.evaluate(() => [...window.ketcher!.editor.struct().atoms.values()].map((atom) => atom.pp.x))
  const center = (Math.min(...before) + Math.max(...before)) / 2
  after.forEach((x, index) => expect(x).toBeCloseTo(2 * center - before[index]))
  await page.keyboard.press('Control+Z')
  const restored = await page.evaluate(() => [...window.ketcher!.editor.struct().atoms.values()].map((atom) => atom.pp.x))
  restored.forEach((x, index) => expect(x).toBeCloseTo(before[index]))
})

test('R11 inline text never opens the native dialog and edits existing text in place', async () => {
  const page = await launch()
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  await page.locator('.bottom-view-bar').getByTestId('mold-text').click()
  await page.mouse.move(300, 230)
  await page.mouse.down()
  await page.mouse.move(320, 240, { steps: 4 })
  await page.mouse.up()
  const editor = page.getByTestId('inline-text-editor')
  await editor.fill('abc')
  await editor.press('Enter')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().texts.size)).toBe(1)
  await expect(page.getByText('文本编辑器', { exact: true })).toHaveCount(0)
  const text = page.locator('[data-ketcher-editor]:visible [data-text-id]').first()
  await text.dblclick()
  await expect(page.getByTestId('inline-text-editor')).toHaveText('abc')
  await page.getByTestId('inline-text-editor').fill('abcd')
  await page.getByTestId('inline-text-editor').press('Enter')
  await expect.poll(() => page.evaluate(() => [...window.ketcher!.editor.struct().texts.values()][0].content)).toContain('abcd')
  expect(await page.evaluate(() => window.ketcher!.editor.struct().texts.size)).toBe(1)
  await expect(page.getByText('文本编辑器', { exact: true })).toHaveCount(0)
})

test('R15 Ctrl+X writes Office formats, deletes, pastes and undoes the selection', async () => {
  const page = await launch()
  await page.evaluate(async () => {
    await window.ketcher!.setMolecule('CCO')
    window.ketcher!.editor.selection('all')
  })
  await page.keyboard.press('Control+X')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(0)
  await expect.poll(() => page.evaluate(() => window.desktopApi.inspectClipboard()).catch(() => []), { timeout: 30_000 }).toContain('CF_ENHMETAFILE')
  await page.keyboard.press('Control+Z')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(3)
  await page.keyboard.press('Control+Y')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(0)
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  await canvas.click({ position: { x: 610, y: 400 } })
  await page.keyboard.press('Control+V')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(3)
  await expect(page.getByRole('alert')).not.toContainText('编辑器命令不可用')
})


test('R10 Space restores exact tool options and active ids', async () => {
  const page = await launch()
  await page.locator('.right-element-panel').getByTestId('mold-atom-O').click()
  await page.keyboard.down('Space')
  await page.keyboard.up('Space')
  await expect(page.locator('.right-element-panel').getByTestId('mold-atom-O')).toHaveClass(/tool-active/)
  await page.locator('.bottom-view-bar').getByTestId('mold-select-lasso').click()
  await page.keyboard.down('Space')
  await page.keyboard.up('Space')
  await expect(page.locator('.bottom-view-bar').getByTestId('mold-select-lasso')).toHaveClass(/tool-active/)
  await page.locator('.left-tool-panel').getByTestId('mold-bond-bold').click()
  await page.keyboard.down('Space')
  await page.keyboard.up('Space')
  await expect(page.locator('.left-tool-panel').getByTestId('mold-bond-bold')).toHaveClass(/tool-active/)
})


test('R15 menu and context cut match keyboard and text fields keep native cut', async () => {
  const page = await launch()
  const prepare = async () => page.evaluate(async () => {
    await window.ketcher!.setMolecule('CCO')
    window.ketcher!.editor.selection('all')
  })
  await prepare()
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: /编辑/ }).click()
  await page.locator('.menu-command-list').getByRole('button', { name: '剪切 Ctrl+X', exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(0)
  await page.keyboard.press('Control+Z')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(3)

  await prepare()
  await page.locator('[data-ketcher-editor]:visible [data-atom-id="0"]').click({ button: 'right', force: true })
  await page.locator('.context-menu').getByRole('menuitem', { name: '剪切 Ctrl+X', exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(0)
  await page.keyboard.press('Control+Z')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(3)

  await page.locator('.bottom-view-bar').getByTestId('mold-text').click()
  await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').click({ position: { x: 340, y: 240 } })
  const editor = page.getByTestId('inline-text-editor')
  await editor.fill('abc')
  await editor.evaluate((node) => {
    const range = document.createRange()
    range.selectNodeContents(node)
    const selection = window.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
  })
  await page.keyboard.press('Control+X')
  await expect(editor).toHaveText('')
})


test('R28 vertical flip mirrors y coordinates and supports undo', async () => {
  const page = await launch()
  await page.evaluate(async () => {
    await window.ketcher!.setMolecule('CCO')
    window.ketcher!.editor.selection('all')
  })
  const before = await page.evaluate(() => [...window.ketcher!.editor.struct().atoms.values()].map((atom) => atom.pp.y))
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: /编辑/ }).click()
  await page.locator('.menu-command-list').getByRole('button', { name: '垂直翻转', exact: true }).click()
  const after = await page.evaluate(() => [...window.ketcher!.editor.struct().atoms.values()].map((atom) => atom.pp.y))
  const center = (Math.min(...before) + Math.max(...before)) / 2
  after.forEach((value, index) => expect(value).toBeCloseTo(2 * center - before[index]))
  await page.keyboard.press('Control+Z')
  const restored = await page.evaluate(() => [...window.ketcher!.editor.struct().atoms.values()].map((atom) => atom.pp.y))
  restored.forEach((value, index) => expect(value).toBeCloseTo(before[index]))
})
