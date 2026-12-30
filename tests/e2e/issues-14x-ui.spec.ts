import { mkdir, rm } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { _electron as electron } from 'playwright'
import { fixture } from '../../packages/core/src/ketcher/testFixtures'

const testDirectory = path.resolve('test-results', 'issues-14x-ui')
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

function rgb(hex: string): string {
  const values = [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16))
  return `rgb(${values.join(', ')})`
}

test('R4/R5/R22 element colors, Chinese text and repeat toggles are consistent', async () => {
  const page = await launch()
  const periodic = page.getByTestId('mold-period-table')
  await periodic.click()
  const picker = page.getByTestId('period-picker')
  await expect(picker).toBeVisible()
  for (const symbol of ['O', 'N', 'Cl', 'C', 'Ce', 'Th'] as const) {
    const color = await picker.getByTestId(`period-element-${symbol}`).evaluate((node) => getComputedStyle(node).color)
    expect(color).toBe(rgb(fixture.color(symbol)))
  }
  await expect(picker.getByTestId('period-element-O')).toHaveAttribute('title', '氧（O）')
  await periodic.click()
  await expect(picker).toHaveCount(0)
  await periodic.click()
  await expect(picker).toBeVisible()
  const extendedButton = page.getByTestId('mold-extended-table')
  await extendedButton.click()
  const extended = page.getByTestId('extended-picker')
  await expect(extended).toBeVisible()
  await expect(extended).toContainText('原子通配')
  await expect(extended).toContainText('基团通配')
  await expect(extended).not.toContainText('Atom Generics')
  await expect(extended.getByTestId('generic-Q')).toHaveAttribute('title', '任意杂原子（除 C、H 外的原子）')
  await extendedButton.click()
  await expect(extended).toHaveCount(0)
  const quick = page.getByTestId('mold-atom-O')
  await periodic.click()
  expect(await quick.evaluate((node) => getComputedStyle(node).color)).toBe(await picker.getByTestId('period-element-O').evaluate((node) => getComputedStyle(node).color))
  await page.locator('.canvas-region').click({ position: { x: 100, y: 500 } })
  await expect(page.getByTestId('period-picker')).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath('R4-R5-element-picker.png') })
})

test('R6 template library keeps categories visible and saves through context menu', async () => {
  const page = await launch()
  await page.locator('.left-tool-panel').getByTestId('mold-template-lib').click()
  const panel = page.getByTestId('template-panel')
  await expect(panel.locator('.template-save-row')).toHaveCount(0)
  await panel.getByTestId('template-group-Aromatics').click()
  await expect(panel.locator('.template-category-list')).toBeVisible()
  await expect(panel.getByTestId('template-group-Aromatics')).toHaveClass(/active/)
  await expect(page.locator('.template-card img')).toHaveCount(18, { timeout: 30_000 })
  await page.screenshot({ path: test.info().outputPath('R6-template-two-columns.png') })
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await page.keyboard.down('Space')
  await page.mouse.move(1050, 650)
  await page.mouse.down()
  await page.mouse.move(1250, 650, { steps: 6 })
  await page.mouse.up()
  await page.keyboard.up('Space')
  await page.evaluate(() => window.ketcher!.editor.selection('all'))
  const atom = page.locator('[data-ketcher-editor]:visible [data-atom-id="0"]')
  await atom.click({ button: 'right', force: true })
  await page.locator('.context-menu').getByRole('menuitem', { name: '存储到模板库', exact: true }).click()
  await expect(panel.getByTestId('template-group-custom')).toHaveClass(/active/)
  await expect(page.locator('.template-card')).toHaveCount(1, { timeout: 15_000 })
})

test('R12/R13/R14 symbol insertion, exclusive sub/sup and semantic icons work inline', async () => {
  const page = await launch()
  await page.locator('.bottom-view-bar').getByTestId('mold-text').click()
  await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').click({ position: { x: 320, y: 230 } })
  const editor = page.getByTestId('inline-text-editor')
  await editor.fill('x')
  await editor.evaluate((node) => {
    const range = document.createRange()
    range.selectNodeContents(node)
    const selection = window.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
  })
  const superscript = page.getByRole('button', { name: '上标', exact: true })
  const subscript = page.getByRole('button', { name: '下标', exact: true })
  await superscript.click()
  await expect(superscript).toHaveClass(/tool-active/)
  await subscript.click()
  await expect(subscript).toHaveClass(/tool-active/)
  await expect(superscript).not.toHaveClass(/tool-active/)
  await page.getByRole('button', { name: '符号', exact: true }).click()
  const panel = page.getByTestId('symbol-panel')
  await expect(panel).toBeVisible()
  for (const symbol of ['α', '±', '→']) await panel.locator(`[data-symbol="${symbol}"]`).click()
  await expect(editor).toContainText('α±→')
  expect(await page.getByRole('button', { name: '斜体', exact: true }).locator('span').evaluate((node) => getComputedStyle(node).fontStyle)).toBe('italic')
  expect(await page.getByRole('button', { name: '下划线', exact: true }).locator('span').evaluate((node) => getComputedStyle(node).textDecorationLine)).toContain('underline')
  for (const name of ['左对齐', '居中', '右对齐', '两端对齐']) {
    await expect(page.locator('.text-format-tools').getByRole('button', { name, exact: true })).toBeVisible()
  }
  await page.screenshot({ path: test.info().outputPath('R12-R14-text-symbols.png') })
})

test('R18 structure check messages are Chinese', async () => {
  const page = await launch()
  await page.evaluate(() => window.ketcher!.setMolecule('C(F)(F)(F)(F)(F)F'))
  const button = page.getByRole('button', { name: '查看结构问题' })
  await expect(button).toBeVisible({ timeout: 15_000 })
  await button.click()
  await expect(page.locator('.error-summary')).toContainText('化合价异常的原子')
  await expect(page.locator('.error-summary')).not.toContainText('Structure contains')
  await page.evaluate(() => window.ketcher!.setMolecule('C1=CC=CC=C1'))
  await expect(page.getByTestId('error-mark')).toHaveCount(0, { timeout: 15_000 })
})

test('R20/R21/R23/R29 alignment, distribution, unique copy and hidden floating tools', async () => {
  const page = await launch()
  await page.getByRole('button', { name: '保存（Ctrl+S）' }).click({ delay: 550 })
  const item = page.locator('.toolbar-dropdown .menu-command').first()
  expect(await item.evaluate((node) => getComputedStyle(node).textAlign)).toBe('left')
  expect(await item.evaluate((node) => getComputedStyle(node).justifyContent)).toBe('space-between')
  await page.locator('.shell-brand').click()
  const titles = ['左对齐', '水平居中', '右对齐', '顶端对齐', '垂直居中', '底端对齐', '横向分布', '纵向分布']
  await page.getByRole('button', { name: '排布', exact: true }).click({ delay: 550 })
  for (const title of titles) {
    const button = page.getByRole('button', { name: title, exact: true })
    await expect(button).toBeVisible()
    await expect(button.locator('svg')).toBeVisible()
    expect(await button.locator('svg path').count()).toBeGreaterThan(0)
  }
  await page.evaluate(async () => {
    await window.ketcher!.setMolecule('C.C.C')
    const editor = window.ketcher!.editor
    const struct = editor.struct().clone()
    const points = [...struct.atoms.values()].sort((a, b) => a.pp.x - b.pp.x)
    points[1].pp.x += 2
    editor.struct(struct)
    editor.selection('all')
  })
  const before = await page.evaluate(() => [...window.ketcher!.editor.struct().atoms.values()].map((atom) => atom.pp.x).sort((a, b) => a - b))
  await page.getByRole('button', { name: '横向分布', exact: true }).click()
  const after = await page.evaluate(() => [...window.ketcher!.editor.struct().atoms.values()].map((atom) => atom.pp.x).sort((a, b) => a - b))
  expect(after[1] - after[0]).toBeCloseTo(after[2] - after[1])
  expect(after[0]).toBeCloseTo(before[0])
  expect(after[2]).toBeCloseTo(before[2])
  await page.keyboard.press('Control+Z')
  const restored = await page.evaluate(() => [...window.ketcher!.editor.struct().atoms.values()].map((atom) => atom.pp.x).sort((a, b) => a - b))
  restored.forEach((value, index) => expect(value).toBeCloseTo(before[index]))
  await page.evaluate(() => window.ketcher!.editor.selection('all'))
  await expect(page.locator('[class*="FloatingTools-module_wrapper"]:visible')).toHaveCount(0)
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: /编辑/ }).click()
  await page.locator('.menu-command-list').getByRole('button', { name: '复制 ▸', exact: true }).click()
  await expect(page.locator('.menu-command-list').getByRole('button', { name: '复制 Ctrl+C', exact: true })).toHaveCount(1)
  await page.locator('.shell-brand').click()
  await page.evaluate(async () => {
    await window.ketcher!.setMolecule('C.C')
    window.ketcher!.editor.selection('all')
  })
  await page.getByRole('button', { name: '排布', exact: true }).click({ delay: 550 })
  await page.getByRole('button', { name: '横向分布', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('请至少框选 3 个独立对象')
  await page.screenshot({ path: test.info().outputPath('R20-R21-arrange.png') })
})
