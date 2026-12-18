import { mkdir, readFile, rm } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type ElectronApplication } from '@playwright/test'
import { _electron as electron } from 'playwright'
import { mockSaveDialog } from './helpers'

const testDirectory = path.resolve('test-results', 'issues-130-ui')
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

test('R1/R2 element controls align and official picker data can be placed', async () => {
  const page = await launch()
  const right = page.locator('.right-element-panel')
  const centers = await right.locator('.periodic-buttons button, .element-grid button').evaluateAll((nodes) => nodes.map((node) => {
    const rect = node.getBoundingClientRect()
    return rect.left + rect.width / 2
  }))
  expect(Math.max(...centers) - Math.min(...centers)).toBeLessThanOrEqual(1)
  const periodicButton = right.getByTestId('mold-period-table')
  await periodicButton.click()
  const picker = page.getByTestId('period-picker')
  await expect(picker).toBeVisible()
  expect(await picker.evaluate((node) => getComputedStyle(node).overflow)).toBe('visible')
  const anchor = await periodicButton.boundingBox()
  const panel = await picker.boundingBox()
  expect(panel!.x + panel!.width).toBeCloseTo(anchor!.x - 6, 0)
  await page.screenshot({ path: test.info().outputPath('R1-R2-periodic-picker.png') })
  await picker.getByTestId('period-element-O').click()
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  await canvas.click({ position: { x: 300, y: 220 } })
  await expect.poll(() => page.evaluate(() => [...window.ketcher!.editor.struct().atoms.values()].some((atom) => atom.label === 'O'))).toBe(true)
  await expect(page.getByTestId('period-picker')).toHaveCount(0)

  for (const label of ['Q', 'G*', 'ACY']) {
    await right.getByTestId('mold-extended-table').click()
    const extended = page.getByTestId('extended-picker')
    if (label === 'ACY') {
      await extended.getByText('非环（链状）', { exact: true }).click()
    }
    await extended.getByTestId(`generic-${label}`).click()
    await canvas.click({ position: { x: 360 + label.length * 45, y: 320 } })
    await expect.poll(() => page.evaluate((expected) => [...window.ketcher!.editor.struct().atoms.values()].some((atom) => atom.label === expected), label)).toBe(true)
  }
  await right.getByTestId('mold-period-table').click()
  await expect(page.getByTestId('period-picker')).toBeVisible()
  await page.locator('.left-tool-panel').getByTestId('mold-bonds').click()
  await expect(page.getByTestId('period-picker')).toHaveCount(0)
  await expect(page.getByTestId('period-table-dialog')).toHaveCount(0)
})

test('R4/R6 grid is visible below a transparent canvas and errors are local', async () => {
  const page = await launch()
  await page.locator('.bottom-view-bar').getByTestId('mold-grid-toggle').click()
  const region = page.locator('.canvas-region')
  const grid = page.getByTestId('mold-grid')
  await expect(grid).toBeVisible()
  expect(await grid.evaluate((node) => getComputedStyle(node).pointerEvents)).toBe('none')
  expect(await region.evaluate((node) => getComputedStyle(node, '::after').backgroundImage)).toBe('none')
  const canvas = page.locator('[data-ketcher-editor]:visible [data-testid="ketcher-canvas"][data-canvasmode="molecules-mode"]')
  const opaqueAncestors = await canvas.evaluate((node) => {
    const result: string[] = []
    for (let current: Element | null = node; current && !current.classList.contains('editor-canvas-host'); current = current.parentElement) {
      if (getComputedStyle(current).backgroundColor !== 'rgba(0, 0, 0, 0)' && getComputedStyle(current).backgroundColor !== 'transparent') {
        result.push(`${current.tagName}.${current.className}`)
      }
    }
    return result
  })
  expect(opaqueAncestors).toEqual([])
  const gridScale = () => grid.evaluate((node) => (node as SVGGElement).getScreenCTM()?.a ?? 0)
  let scale = await gridScale()
  for (const zoom of [0.5, 2]) {
    await page.evaluate((value) => window.ketcher!.editor.zoom(value), zoom)
    await expect.poll(gridScale).not.toBe(scale)
    scale = await gridScale()
  }
  await page.screenshot({ path: test.info().outputPath('R4-grid.png') })
  await page.evaluate(async () => {
    await window.ketcher!.setMolecule('CCO')
    const editor = window.ketcher!.editor
    const struct = editor.struct().clone()
    struct.atoms.get(1)!.pp = struct.atoms.get(0)!.pp
    editor.struct(struct)
  })
  await expect(page.getByTestId('error-mark').first()).toBeVisible({ timeout: 15_000 })
  await expect(page.getByTestId('live-check-results')).toHaveCount(0)
  await page.evaluate(() => {
    const editor = window.ketcher!.editor
    const struct = editor.struct().clone()
    struct.atoms.get(1)!.pp.x += 1
    editor.struct(struct)
  })
  await expect(page.getByTestId('error-mark')).toHaveCount(0, { timeout: 15_000 })
  await page.evaluate(() => window.ketcher!.setMolecule('C(F)(F)(F)(F)(F)F'))
  await expect(page.getByRole('button', { name: '查看结构问题' })).toBeVisible({ timeout: 15_000 })
  expect(await page.evaluate(() => window.ketcher!.editor.options().showValenceWarnings)).toBe(true)
})

test('R8 template library has 15 built-in groups and places a template', async () => {
  const page = await launch()
  const anchor = page.locator('.left-tool-panel').getByTestId('mold-template-lib')
  await anchor.click()
  const panel = page.getByTestId('template-panel')
  await expect(panel).toBeVisible()
  const categories = panel.locator('.template-category-list')
  await expect(categories.locator('button:not([data-testid="template-group-recent"]):not([data-testid="template-group-custom"])')).toHaveCount(15)
  await expect(categories.getByTestId('template-group-Functional Groups')).toHaveText(/^基团/)
  await expect(categories.getByTestId('template-group-custom')).toHaveText(/^我的模板/)
  const anchorBounds = await anchor.boundingBox()
  const panelBounds = await panel.boundingBox()
  expect(panelBounds!.x).toBeCloseTo(anchorBounds!.x + anchorBounds!.width + 6, 0)
  await panel.getByTestId('template-group-Aromatics').click()
  await expect(page.locator('.template-card')).toHaveCount(18)
  await expect(page.locator('.template-card img')).toHaveCount(18, { timeout: 30_000 })
  await expect.poll(() => page.locator('.template-card img').first().evaluate((node) => (node as HTMLImageElement).naturalWidth)).toBe(180)
  await page.screenshot({ path: test.info().outputPath('R8-template-library.png') })
  await page.locator('.template-card').first().locator('.template-preview').click()
  await expect.poll(() => page.evaluate(() => {
    const editor = window.ketcher!.editor as unknown as { tool: () => unknown }
    const tool = editor.tool() as { constructor?: { name?: string } } | null
    return tool?.constructor?.name
  })).toBe('TemplateTool')
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  await canvas.click({ position: { x: 850, y: 430 } })
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBeGreaterThan(0)
  await expect(panel).toHaveCount(0)
})

test('R14/R17 save formats and color dialog boundaries are correct', async () => {
  const page = await launch()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  const captureDialog = async (target: string, extension: string) => {
    await mockSaveDialog(app, target, extension)
    await app.evaluate(({ dialog }) => {
      const global = globalThis as typeof globalThis & { capturedFilters?: unknown; capturedDefaultPath?: string }
      global.capturedFilters = undefined
      global.capturedDefaultPath = undefined
      const chooseFormat = dialog.showSaveDialog
      dialog.showSaveDialog = async (ownerOrOptions: import('electron').BaseWindow | import('electron').SaveDialogOptions, maybeOptions?: import('electron').SaveDialogOptions) => {
        const options = (maybeOptions ?? ownerOrOptions) as Electron.SaveDialogOptions
        global.capturedFilters = options.filters
        global.capturedDefaultPath = options.defaultPath
        return chooseFormat(options)
      }
    })
  }
  await captureDialog(path.join(testDirectory, 'save-only.mold'), 'mold')
  await page.getByRole('button', { name: '保存（Ctrl+S）' }).click({ delay: 550 })
  await page.locator('.toolbar-dropdown').getByRole('button', { name: '保存' }).click()
  await expect.poll(() => app.evaluate(() => (globalThis as typeof globalThis & { capturedFilters?: Array<{ name: string }> }).capturedFilters)).toEqual([{ name: '分子设计文档（.mold）', extensions: ['mold'] }])
  await captureDialog(path.join(testDirectory, 'save-as.mol'), 'mol')
  await page.getByRole('button', { name: '保存（Ctrl+S）' }).click({ delay: 550 })
  await page.locator('.toolbar-dropdown').getByRole('button', { name: '另存为' }).click()
  await expect.poll(() => app.evaluate(() => (globalThis as typeof globalThis & { capturedFilters?: unknown }).capturedFilters)).toEqual([
    { name: '分子设计文档（.mold）', extensions: ['mold'] },
    { name: 'MOL V3000（.mol）', extensions: ['mol'] },
    { name: 'MOL V2000（.mol）', extensions: ['mol'] },
    { name: 'RXN 反应（.rxn）', extensions: ['rxn'] },
    { name: 'SDF（.sdf）', extensions: ['sdf'] },
    { name: 'SMILES（.smi）', extensions: ['smi'] },
    { name: 'ChemDraw XML（.cdxml）', extensions: ['cdxml'] },
    { name: 'ChemDraw 二进制（.cdx）', extensions: ['cdx'] },
  ])
  expect(await app.evaluate(() => (globalThis as typeof globalThis & { capturedDefaultPath?: string }).capturedDefaultPath)).toMatch(/\.mold$/i)
  await expect.poll(async () => {
    try {
      return await readFile(path.join(testDirectory, 'save-as.mol'), 'utf8')
    } catch {
      return ''
    }
  }).toContain('V3000')
  await page.getByRole('button', { name: '保存（Ctrl+S）' }).click({ delay: 550 })
  expect(await page.locator('.toolbar-dropdown .menu-command').first().evaluate((node) => getComputedStyle(node).textAlign)).toBe('left')

  await page.getByRole('button', { name: '颜色', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '颜色' })
  const dialogWidths: number[] = []
  for (const tab of ['本体颜色', '区域高亮', '填充环']) {
    await dialog.getByRole('button', { name: tab, exact: true }).click()
    const bounds = await dialog.boundingBox()
    dialogWidths.push(bounds!.width)
    const controls = await dialog.locator('button, input, .color-sv-board').evaluateAll((nodes) => nodes.map((node) => {
      const rect = node.getBoundingClientRect()
      return { left: rect.left, right: rect.right }
    }))
    expect(controls.every((control) => control.left >= bounds!.x - 1 && control.right <= bounds!.x + bounds!.width + 1)).toBe(true)
    await page.screenshot({ path: test.info().outputPath(`R17-color-${tab}.png`) })
  }
  expect(Math.max(...dialogWidths) - Math.min(...dialogWidths)).toBe(0)
})
