import { execFileSync } from 'node:child_process'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { _electron as electron } from 'playwright'
import { mockSaveDialog } from './helpers'

const testDirectory = path.resolve('test-results', 'issues-14x-canvas')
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

async function pathPoint(path: Locator): Promise<{ x: number; y: number }> {
  return path.evaluate((node) => {
    const element = node as SVGPathElement
    const local = element.getPointAtLength(element.getTotalLength() / 2)
    const point = local.matrixTransform(element.getScreenCTM()!)
    return { x: point.x, y: point.y }
  })
}

async function saveSvg(page: Page, target: string): Promise<string> {
  await mockSaveDialog(app, target, 'svg')
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: '文件 ▸', exact: true }).click()
  const menu = page.locator('.full-menu-popup')
  await menu.getByRole('button', { name: /^导出 ▸$/ }).click()
  await menu.getByRole('button', { name: '导出图片 SVG', exact: true }).click()
  await expect.poll(async () => {
    try {
      return await readFile(target, 'utf8')
    } catch (error) {
      return String(error)
    }
  }).toContain('<svg')
  return readFile(target, 'utf8')
}

test('R1/R3 model grid and overlays follow zoom/pan and never export', async () => {
  const page = await launch()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await page.locator('.bottom-view-bar').getByTestId('mold-grid-toggle').click()
  const grid = page.getByTestId('mold-grid')
  await expect(grid).toBeVisible()
  const gridScale = () => grid.evaluate((node) => (node as SVGGElement).getScreenCTM()?.a ?? 0)
  const initialGridScale = await gridScale()
  await page.locator('.left-tool-panel').getByTestId('mold-bracket-square').click()
  await page.mouse.move(330, 230)
  await page.mouse.down()
  await page.mouse.move(430, 340, { steps: 5 })
  await page.mouse.up()
  const bracket = page.locator('.bracket-path').first()
  const initialBracket = await bracket.getAttribute('transform')
  await page.keyboard.press('Control+=')
  await expect.poll(gridScale).not.toBe(initialGridScale)
  await expect.poll(() => bracket.getAttribute('transform')).not.toBe(initialBracket)
  const actualZoom = await page.evaluate(() => window.ketcher!.editor.zoom())
  expect(actualZoom).toBeGreaterThan(1)
  await expect(page.locator('.zoom-value')).toHaveText(`${Math.round(actualZoom / 1.5 * 100)}%`)
  const zoomedGridScale = await gridScale()
  const gridOffset = () => grid.evaluate((node) => (node as SVGGElement).getScreenCTM()?.e ?? 0)
  const zoomedGridOffset = await gridOffset()
  const zoomedBracket = await bracket.getAttribute('transform')
  await page.locator('.bottom-view-bar').getByTestId('mold-hand').click()
  await page.mouse.move(760, 480)
  await page.mouse.down()
  await page.mouse.move(820, 520, { steps: 6 })
  await page.mouse.up()
  // 拖动只改变平移，不改变缩放
  await expect.poll(gridOffset).not.toBe(zoomedGridOffset)
  await expect.poll(gridScale).toBe(zoomedGridScale)
  await expect.poll(() => bracket.getAttribute('transform')).not.toBe(zoomedBracket)
  await page.evaluate(() => {
    const editor = window.ketcher!.editor
    const struct = editor.struct().clone()
    struct.atoms.get(1)!.pp = struct.atoms.get(0)!.pp
    editor.struct(struct)
  })
  const error = page.getByTestId('error-mark').first()
  await expect(error).toBeVisible({ timeout: 15_000 })
  const before = await error.getAttribute('d')
  await page.keyboard.press('Control+=')
  await expect.poll(() => error.getAttribute('d')).not.toBe(before)
  await page.locator('.bottom-view-bar').getByTestId('mold-grid-toggle').click()
  await expect(page.getByTestId('mold-grid')).toHaveCount(0)
  const svg = await saveSvg(page, path.join(testDirectory, 'grid-free.svg'))
  expect(svg).not.toContain('mold-grid')
  await page.screenshot({ path: test.info().outputPath('R1-R3-canvas-sync.png') })
})

test('R2 brackets have no cursor ghost, live preview, selection, undo, lasso and eraser behavior', async () => {
  const page = await launch()
  await page.locator('.left-tool-panel').getByTestId('mold-bracket-square').click()
  await page.mouse.move(310, 240)
  // AC-019：落笔前不再有跟随鼠标的括号，只有按下拖画时才出现预览。
  await expect(page.locator('.bracket-ghost')).toHaveCount(0)
  await expect(page.locator('.bracket-path')).toHaveCount(0)
  await page.mouse.down()
  await page.mouse.move(410, 350, { steps: 5 })
  await expect(page.locator('.bracket-path')).toHaveCount(2)
  await page.mouse.up()
  await expect(page.locator('[data-bracket-id]')).toHaveCount(1)
  await expect(page.locator('.bracket-ghost')).toHaveCount(0)
  const path = page.locator('.bracket-path').first()
  const before = await path.getAttribute('transform')
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  const point = await pathPoint(path)
  await page.mouse.click(point.x, point.y)
  await expect(path).toHaveAttribute('data-bracket-selected', 'true')
  expect(await path.getAttribute('transform')).toBe(before)
  await page.mouse.move(270, 190)
  await page.mouse.down()
  await page.mouse.move(460, 400, { steps: 6 })
  await page.mouse.up()
  await expect(path).toHaveAttribute('data-bracket-selected', 'true')
  await page.keyboard.press('Delete')
  await expect(page.locator('.bracket-path')).toHaveCount(0)
  await page.keyboard.press('Control+Z')
  await expect(page.locator('.bracket-path')).toHaveCount(2)
  await page.locator('.left-tool-panel').getByTestId('mold-erase').click()
  await page.mouse.click(point.x, point.y)
  await expect(page.locator('.bracket-path')).toHaveCount(0)
  await page.keyboard.press('Control+Z')
  await expect(page.locator('.bracket-path')).toHaveCount(2)
  await page.locator('.bottom-view-bar').getByTestId('mold-select-lasso').click()
  await page.mouse.move(270, 190)
  await page.mouse.down()
  for (const [x, y] of [[460, 190], [460, 400], [270, 400], [270, 190]]) await page.mouse.move(x, y, { steps: 3 })
  await page.mouse.up()
  await expect(page.locator('.bracket-path').first()).toHaveAttribute('data-bracket-selected', 'true')
  await page.locator('.left-tool-panel').getByTestId('mold-bracket-round').click()
  await page.mouse.move(600, 420)
  await expect(page.locator('.bracket-ghost')).toHaveCount(0)
  await expect(page.locator('.bracket-path')).toHaveCount(2)
  await page.keyboard.press('Escape')
  await expect(page.locator('.bracket-ghost')).toHaveCount(0)
})

test('R8 bold mode clicks existing bonds without adding bonds and still draws on blank canvas', async () => {
  const page = await launch()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  const bold = page.locator('.left-tool-panel').getByTestId('mold-bond-bold')
  const bond = page.locator('[data-ketcher-editor]:visible [data-bondid="0"]')
  await bold.click()
  await bond.click({ force: true })
  await expect(bond).toHaveCSS('stroke-width', '3.2px')
  expect(await page.evaluate(() => window.ketcher!.editor.struct().bonds.size)).toBe(2)
  await bond.click({ force: true })
  await expect(bond).not.toHaveCSS('stroke-width', '3.2px')
  expect(await page.evaluate(() => window.ketcher!.editor.struct().bonds.size)).toBe(2)
  await page.mouse.move(500, 430)
  await page.mouse.down()
  await page.mouse.move(570, 430, { steps: 5 })
  await page.mouse.up()
  expect(await page.evaluate(() => window.ketcher!.editor.struct().bonds.size)).toBe(3)
  await expect(page.locator('[data-ketcher-editor]:visible [data-bondid]').last()).toHaveCSS('stroke-width', '3.2px')
  await page.keyboard.press('Control+Z')
  await page.keyboard.press('Control+Z')
  expect(await page.evaluate(() => window.ketcher!.editor.struct().bonds.size)).toBe(2)
})

async function colorAtom(page: Page, id: number, color: string): Promise<void> {
  await page.evaluate((atomId) => window.ketcher!.editor.selection({ atoms: [atomId] }), id)
  await page.getByRole('button', { name: '颜色', exact: true }).click()
  await page.getByRole('textbox', { name: '颜色十六进制' }).fill(color)
  await page.getByRole('button', { name: '应用颜色', exact: true }).click()
}

test('R17 reversed selection, whole-canvas copy and pointer tracking preserve colors without ghosts', async () => {
  const page = await launch()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await colorAtom(page, 0, '#1A73E8')
  await colorAtom(page, 1, '#AE0B2A')
  await page.evaluate(() => window.ketcher!.editor.selection({ atoms: [1, 0], bonds: [0] }))
  await page.keyboard.press('Control+C')
  await expect.poll(() => page.evaluate(() => window.desktopApi.readKetClipboard().catch(() => ''))).toContain('mol0')
  await page.mouse.move(850, 520)
  await page.waitForTimeout(80)
  await page.keyboard.press('Control+V')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(5)
  await expect(page.locator('[data-ketcher-editor]:visible [data-atom-id="3"]')).toHaveCSS('fill', 'rgb(26, 115, 232)')
  await expect(page.locator('[data-ketcher-editor]:visible [data-atom-id="4"]')).toHaveCSS('fill', 'rgb(174, 11, 42)')

  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await colorAtom(page, 0, '#1A73E8')
  await colorAtom(page, 1, '#AE0B2A')
  await page.evaluate(() => window.ketcher!.editor.selection(null))
  await page.keyboard.press('Control+C')
  await expect.poll(async () => {
    const ket = await page.evaluate(() => window.desktopApi.readKetClipboard().catch(() => ''))
    if (!ket.startsWith('{')) return 0
    return Object.values(JSON.parse(ket) as Record<string, { atoms?: unknown[] }>).flatMap((node) => node.atoms ?? []).length
  }).toBe(3)
  await page.mouse.move(980, 580)
  await page.waitForTimeout(80)
  await page.keyboard.press('Control+V')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(6)
  await expect(page.locator('[data-ketcher-editor]:visible [data-atom-id="3"]')).toHaveCSS('fill', 'rgb(26, 115, 232)')
  await expect(page.locator('[data-ketcher-editor]:visible [data-atom-id="4"]')).toHaveCSS('fill', 'rgb(174, 11, 42)')

  await page.evaluate(() => window.ketcher!.editor.selection('all'))
  await page.getByRole('button', { name: '复制', exact: true }).click({ delay: 550 })
  await page.locator('.toolbar-dropdown').getByRole('button', { name: '复制为 SMILES' }).click()
  await expect.poll(async () => {
    try {
      return await page.evaluate(async () => ({
        ket: await window.desktopApi.readKetClipboard(),
        smiles: await window.desktopApi.readTextClipboard(),
      }))
    } catch (error) {
      return { readError: String(error) }
    }
  }).toEqual({ ket: '', smiles: 'CCO.CCO' })

  const readCounts = () => page.evaluate(() => {
    const struct = window.ketcher!.editor.struct()
    return { atoms: struct.atoms.size, bonds: struct.bonds.size }
  })
  expect(await readCounts()).toEqual({ atoms: 6, bonds: 4 })
  await page.keyboard.press('Control+V')
  await expect.poll(readCounts).toEqual({ atoms: 12, bonds: 8 })
  await expect.poll(() => page.locator('[data-ketcher-editor]:visible [data-atom-id]').evaluateAll((atoms) => {
    const customColors = ['rgb(26, 115, 232)', 'rgb(174, 11, 42)']
    return Object.fromEntries(atoms.flatMap((atom) => {
      const fill = getComputedStyle(atom).fill
      return customColors.includes(fill) ? [[atom.getAttribute('data-atom-id'), fill]] : []
    }))
  })).toEqual({
    0: 'rgb(26, 115, 232)',
    1: 'rgb(174, 11, 42)',
    3: 'rgb(26, 115, 232)',
    4: 'rgb(174, 11, 42)',
  })
})

test('B02 SVG export extent ignores canvas zoom instead of auto-scaling to 800px', async () => {
  const page = await launch()
  await page.evaluate(async () => {
    await window.ketcher!.setMolecule('CCO')
    window.ketcher!.editor.selection('all')
  })
  const first = await saveSvg(page, path.join(testDirectory, 'zoom-1.svg'))
  const width = (svg: string) => Number(/width="([0-9.]+)"/.exec(svg)?.[1])
  await page.keyboard.press('Control+=')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.zoom())).toBeCloseTo(1.6)
  await page.keyboard.press('Control+=')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.zoom())).toBeCloseTo(1.7)
  const second = await saveSvg(page, path.join(testDirectory, 'zoom-2.svg'))
  expect(width(first)).toBeGreaterThan(0)
  // B02 产品规则：矢量导出物理尺寸与画布当前 zoom 解耦（旧行为“跟随 zoom”已废弃）。
  expect(width(second)).toBeCloseTo(width(first), 2)
  expect(width(first)).toBeLessThan(300)
})

test('R17 external KET pastes as an added fragment at the pointer', async () => {
  const page = await launch()
  const payload = await page.evaluate(async () => {
    await window.ketcher!.setMolecule('CCO')
    const ket = await window.ketcher!.getKet()
    const image = await window.ketcher!.generateImage(ket, { outputFormat: 'svg' })
    return { Ket: ket, Svg: await image.text() }
  })
  await page.evaluate(() => window.ketcher!.setMolecule('N'))
  await page.getByRole('button', { name: '复制', exact: true }).click({ delay: 550 })
  await page.locator('.toolbar-dropdown').getByRole('button', { name: '复制为 SMILES' }).click()
  await expect.poll(() => page.evaluate(() => window.desktopApi.readTextClipboard())).toBe('N')
  const request = path.join(testDirectory, 'external-ket.json')
  await writeFile(request, JSON.stringify(payload), 'utf8')
  const helper = process.env.MOLDESIGN_EXECUTABLE
    ? path.join(path.dirname(process.env.MOLDESIGN_EXECUTABLE), 'resources', 'office', 'MolDesign.Office.exe')
    : path.resolve('resources', 'office', 'MolDesign.Office.exe')
  await expect.poll(() => {
    try {
      execFileSync(helper, ['copy', request], { timeout: 30_000, stdio: 'pipe' })
      return true
    } catch (error) {
      const failure = error as { stderr?: Buffer }
      console.log(`外部 KET 写板失败：${failure.stderr?.toString() ?? String(error)}`)
      return false
    }
  }, { timeout: 30_000 }).toBe(true)
  await expect.poll(() => page.evaluate(() => window.desktopApi.readKetClipboard().catch(() => ''))).toContain('mol0')
  await page.mouse.move(850, 480)
  await page.waitForTimeout(80)
  await page.keyboard.press('Control+V')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(4)
  expect(await page.evaluate(() => [...window.ketcher!.editor.struct().atoms.values()].some((atom) => atom.label === 'N'))).toBe(true)
})
