import { copyFile, readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { unzipSync, strFromU8 } from 'fflate'
import { closeApps, launchApp } from './helpers'
import { exportSvg, openFile, saveMold } from './helpers/documentStyle'

test.afterEach(closeApps)

const GREEN = 'rgb(22, 128, 58)'
const RED = 'rgb(226, 0, 26)'
const BLUE = 'rgb(26, 115, 232)'

const openColorPanel = async (page: Page) => {
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: '结构' }).click()
  await page.locator('.menu-command-list [data-command-id="structure.color"]').click()
  const panel = page.getByTestId('color-dialog')
  await expect(panel).toBeVisible()
  return panel
}

const selectBonds = (page: Page, bonds: number[]) => page.evaluate((ids) => window.ketcher!.editor.selection({ bonds: ids }), bonds)
const selectAtoms = (page: Page, atoms: number[]) => page.evaluate((ids) => window.ketcher!.editor.selection({ atoms: ids }), atoms)

const bondStroke = (page: Page, id: number) => page.evaluate((bondId) => {
  const root = document.querySelector('.editor-tab-content.active') ?? document
  const bond = root.querySelector<SVGElement>(`[data-bondid="${bondId}"]`)
  return bond ? getComputedStyle(bond).stroke : ''
}, id)

const ket = (page: Page) => page.evaluate(async () => {
  // KET 会把 selected 写进去；核对图稿本身时剥掉选择标记，但不要改编辑器选区。
  const raw = await window.ketcher!.getKet()
  const data = JSON.parse(raw) as Record<string, unknown>
  const strip = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(strip)
    if (!value || typeof value !== 'object') return value
    const record = value as Record<string, unknown>
    delete record.selected
    for (const key of Object.keys(record)) record[key] = strip(record[key])
    return record
  }
  return JSON.stringify(strip(data))
})

const state = async (page: Page) => ({
  ket: await ket(page),
  history: await page.evaluate(() => window.ketcher!.editor.historyPtr),
  documentState: await page.getByTestId('document-state').innerText(),
})

const glowFill = (page: Page) => page.evaluate(() => {
  const glow = document.querySelector('.editor-tab-content.active .mold-visual-glow')
  return glow ? getComputedStyle(glow).fill : ''
})

const expectActiveEditor = async (page: Page, index: number) => {
  await expect(page.getByRole('tab').nth(index)).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByTestId('editor-status')).toContainText('已就绪', { timeout: 30_000 })
}

const storedStyling = async (filePath: string) => {
  const files = unzipSync(new Uint8Array(await readFile(filePath)))
  return files['styling.json'] ? JSON.parse(strFromU8(files['styling.json'])) as { colorOverrides: Array<Record<string, unknown>>; highlights: Array<{ atoms?: number[]; bonds?: number[]; color: string; kind?: string }> } : null
}

const openSavedCopy = async (page: Page, app: Parameters<typeof openFile>[1], filePath: string) => {
  const copy = filePath.replace(/\.mold$/, '-reopened.mold')
  await copyFile(filePath, copy)
  await openFile(page, app, copy)
  await page.waitForTimeout(300)
}

const paint = async (page: Page, atoms: number[], bonds: number[], mode: '本体颜色' | '区域高亮' | '填充环',
  color: string | null, cancel = false) => {
  await page.evaluate(selection => window.ketcher!.editor.selection(selection), { atoms, bonds })
  const panel = await openColorPanel(page)
  await panel.getByRole('button', { name: mode, exact: true }).click()
  if (color) await panel.getByRole('button', { name: '颜色 ' + color, exact: true }).click()
  else {
    await panel.getByTestId('clear-color').click()
    await expect(panel.getByTestId('clear-color')).toHaveAttribute('aria-pressed', 'true')
  }
  if (cancel) await page.keyboard.press('Escape')
  else await panel.getByTestId('apply-color').click()
  await expect(panel).toBeHidden()
  await page.evaluate(() => window.ketcher!.editor.selection(null))
}

test('同一环从不同原子或键进入可替换、填白、透明和再填，不动另一个环', async ({}, info) => {
  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1.C1CCCCC1'))
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  const before = await ket(page)
  const rings = page.locator('.editor-tab-content.active .mold-ring-fill')
  const colors = () => rings.evaluateAll(nodes => nodes.map(n => getComputedStyle(n).fill).sort())
  await paint(page, [6], [], '填充环', '#16803A')
  await paint(page, [0], [], '填充环', '#E2001A')
  await expect.poll(colors).toEqual([GREEN, RED].sort())
  await paint(page, [3], [], '填充环', '#1A73E8')
  await expect.poll(colors).toEqual([GREEN, BLUE].sort())
  await paint(page, [], [1], '填充环', '#FFFFFF')
  const white = page.locator('.editor-tab-content.active .mold-ring-fill[fill="#FFFFFF"]')
  await expect(white).toHaveCSS('fill-opacity', '1')
  await expect(rings).toHaveCount(2)
  await paint(page, [1], [], '填充环', null, true)
  await expect(white).toHaveCount(1)
  await paint(page, [4], [], '填充环', null)
  await expect.poll(colors).toEqual([GREEN])
  await page.keyboard.press('Control+z')
  await expect(white).toHaveCount(1)
  await page.keyboard.press('Control+y')
  await expect.poll(colors).toEqual([GREEN])
  await paint(page, [2], [], '填充环', '#1A73E8')
  expect(await ket(page)).toBe(before)
  const file = info.outputPath('ring-replacement.mold')
  await saveMold(page, app, file)
  expect((await storedStyling(file))?.highlights).toHaveLength(2)
  await openSavedCopy(page, app, file)
  await expect.poll(colors).toEqual([GREEN, BLUE].sort())
  await paint(page, [5], [], '填充环', null)
  await expect.poll(colors).toEqual([GREEN])
  const svg = await exportSvg(page, app, info.outputPath('ring-cleared.svg'))
  expect(svg.match(/class="mold-ring-fill"/g)).toHaveLength(1)
  expect(svg).toContain('fill="#16803A"')
})

test('共边双环分别填色和清除，不填到整个外轮廓', async ({}, info) => {
  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccc2ccccc2c1'))
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await paint(page, [0], [], '填充环', '#E2001A')
  await paint(page, [5], [], '填充环', '#16803A')
  await paint(page, [9], [], '填充环', '#1A73E8')
  const rings = page.locator('.editor-tab-content.active .mold-ring-fill')
  await expect(rings).toHaveCount(2)
  expect(await rings.evaluateAll(nodes => nodes.map(n => (n as SVGPolygonElement).points.length))).toEqual([6, 6])
  await page.screenshot({ path: info.outputPath('fused-rings.png') })
  await paint(page, [2], [], '填充环', null)
  await expect(rings).toHaveCount(1)
  await expect(rings).toHaveCSS('fill', GREEN)
  const file = info.outputPath('fused-rings.mold')
  await saveMold(page, app, file)
  const fills = (await storedStyling(file))?.highlights
  expect(fills).toHaveLength(1)
  expect(fills?.[0].atoms?.sort((a, b) => a - b)).toEqual([3, 4, 5, 6, 7, 8])
})

test('可见氧和键的本体颜色、高亮独立替换，局部清除保留同批的其余对象', async ({}, info) => {
  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  const before = await ket(page)
  const oxygen = page.locator('.editor-tab-content.active text[data-atom-id="2"]')
  const glow = page.locator('.editor-tab-content.active .mold-visual-glow')
  const strokes = () => glow.evaluateAll(nodes => nodes.map(n => getComputedStyle(n).stroke).sort())
  const original = await oxygen.evaluate(n => getComputedStyle(n).fill)
  const originalBond = await bondStroke(page, 0)
  await paint(page, [2], [0, 1], '本体颜色', '#E2001A')
  await expect(oxygen).toHaveCSS('fill', RED)
  await paint(page, [2], [0], '本体颜色', '#16803A')
  await expect(oxygen).toHaveCSS('fill', GREEN)
  await expect.poll(() => bondStroke(page, 0)).toBe(GREEN)
  await expect.poll(() => bondStroke(page, 1)).toBe(RED)
  await paint(page, [1, 2], [0, 1], '区域高亮', '#1A73E8')
  await expect.poll(strokes).toEqual([BLUE, BLUE, BLUE, BLUE])
  await paint(page, [1], [0], '区域高亮', '#E2001A')
  await expect.poll(strokes).toEqual([BLUE, BLUE, RED, RED].sort())
  await paint(page, [1], [0], '区域高亮', null)
  await expect.poll(strokes).toEqual([BLUE, BLUE])
  await expect.poll(() => bondStroke(page, 0)).toBe(GREEN)
  await page.keyboard.press('Control+z')
  await expect.poll(strokes).toEqual([BLUE, BLUE, RED, RED].sort())
  await page.keyboard.press('Control+y')
  await expect.poll(strokes).toEqual([BLUE, BLUE])
  expect(await ket(page)).toBe(before)
  const file = info.outputPath('body-and-glow.mold')
  await saveMold(page, app, file)
  await openSavedCopy(page, app, file)
  await expect.poll(strokes).toEqual([BLUE, BLUE])
  await expect(oxygen).toHaveCSS('fill', GREEN)
  const svg = await exportSvg(page, app, info.outputPath('body-and-glow.svg'))
  expect(svg.match(/class="mold-visual-glow"/g)).toHaveLength(2)
  expect(svg).toContain('stroke="#1A73E8"')
  expect(svg).toContain('stroke: ' + GREEN)
  await paint(page, [2], [0], '本体颜色', null)
  await expect(oxygen).toHaveCSS('fill', original)
  await expect.poll(() => bondStroke(page, 0)).toBe(originalBond)
  await expect.poll(() => bondStroke(page, 1)).toBe(RED)
  await expect.poll(strokes).toEqual([BLUE, BLUE])
  await page.keyboard.press('Control+z')
  await expect(oxygen).toHaveCSS('fill', GREEN)
  await page.keyboard.press('Control+y')
  await expect(oxygen).toHaveCSS('fill', original)
})

test('试色锁定打开时的键 A：点 B 不染色，取消还原 A 与保存点', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CC.CC'))
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await selectBonds(page, [0])
  const before = await state(page)
  const beforeA = await bondStroke(page, 0)
  const beforeB = await bondStroke(page, 1)
  const panel = await openColorPanel(page)
  await panel.getByRole('button', { name: '颜色 #E2001A', exact: true }).click()
  await expect.poll(() => bondStroke(page, 0)).toBe(RED)
  await panel.getByRole('button', { name: '颜色 #1A73E8', exact: true }).click()
  await expect.poll(() => bondStroke(page, 0)).toBe(BLUE)
  expect(await bondStroke(page, 1)).toBe(beforeB)

  // 面板不遮挡画布：点另一根键只改变编辑器选区，试色仍留在 A。
  await selectBonds(page, [1])
  await page.waitForTimeout(200)
  expect(await bondStroke(page, 0)).toBe(BLUE)
  expect(await bondStroke(page, 1)).toBe(beforeB)

  await panel.getByRole('button', { name: '取消', exact: true }).click()
  await expect(panel).toHaveCount(0)
  await expect.poll(() => bondStroke(page, 0)).toBe(beforeA)
  expect(await state(page)).toEqual(before)
  expect(await state(page)).toEqual(before)
})

test('应用只写到锁定目标；关闭后才能给 B 上色，一次撤销回修前', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CC.CC'))
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await selectBonds(page, [0])
  const beforeA = await bondStroke(page, 0)
  const beforeB = await bondStroke(page, 1)
  let panel = await openColorPanel(page)
  await panel.getByRole('button', { name: '颜色 #1A73E8', exact: true }).click()
  await panel.getByRole('button', { name: '应用颜色', exact: true }).click()
  await expect(panel).toHaveCount(0)
  await expect.poll(() => bondStroke(page, 0)).toBe(BLUE)
  expect(await bondStroke(page, 1)).toBe(beforeB)

  // 面板关闭后，另一根键才是新的试色目标。
  await selectBonds(page, [1])
  panel = await openColorPanel(page)
  await panel.getByRole('button', { name: '颜色 #E2001A', exact: true }).click()
  await panel.getByRole('button', { name: '应用颜色', exact: true }).click()
  await expect.poll(() => bondStroke(page, 1)).toBe(RED)
  expect(await bondStroke(page, 0)).toBe(BLUE)

  await page.keyboard.press('Control+z')
  await page.waitForTimeout(300)
  expect(await bondStroke(page, 1)).toBe(beforeB)
  expect(await bondStroke(page, 0)).toBe(BLUE)
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(300)
  expect(await bondStroke(page, 0)).toBe(beforeA)
})

test('区域高亮与填充环绕开锁定目标：预览可取消，应用后可撤销', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await selectAtoms(page, [0, 1, 2])
  let panel = await openColorPanel(page)
  await panel.getByRole('button', { name: '区域高亮', exact: true }).click()
  await panel.getByRole('button', { name: '颜色 #16803A', exact: true }).click()
  await expect(page.locator('.editor-tab-content.active .mold-visual-glow')).toHaveCount(3)
  await panel.getByRole('button', { name: '取消', exact: true }).click()
  await expect(page.locator('.editor-tab-content.active .mold-visual-glow')).toHaveCount(0)

  await selectAtoms(page, [0, 1, 2])
  panel = await openColorPanel(page)
  await panel.getByRole('button', { name: '区域高亮', exact: true }).click()
  await panel.getByRole('button', { name: '颜色 #16803A', exact: true }).click()
  await panel.getByRole('button', { name: '应用颜色', exact: true }).click()
  await expect(page.locator('.editor-tab-content.active .mold-visual-glow')).toHaveCount(3)
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(300)
  await expect(page.locator('.editor-tab-content.active .mold-visual-glow')).toHaveCount(0)

  await selectAtoms(page, [0])
  panel = await openColorPanel(page)
  await panel.getByRole('button', { name: '填充环', exact: true }).click()
  await panel.getByRole('button', { name: '颜色 #E2001A', exact: true }).click()
  await panel.getByRole('button', { name: '应用颜色', exact: true }).click()
  await expect(page.locator('.editor-tab-content.active .mold-ring-fill')).toHaveCount(1)
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(300)
  await expect(page.locator('.editor-tab-content.active .mold-ring-fill')).toHaveCount(0)
})

test('面板打开时切稿，预览不写到另一份图稿', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CC.CC'))
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await selectBonds(page, [0])
  const before = await ket(page)
  const beforeA = await bondStroke(page, 0)
  const beforeB = await bondStroke(page, 1)
  const panel = await openColorPanel(page)
  await panel.getByRole('button', { name: '颜色 #1A73E8', exact: true }).click()
  await expect.poll(() => bondStroke(page, 0)).toBe(BLUE)

  await page.getByTestId('new-document-tab').click()
  await expectActiveEditor(page, 1)
  await page.evaluate(() => window.ketcher!.setMolecule('CC.CC'))
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  expect(await page.locator('.editor-tab-content.active .mold-visual-glow').count()).toBe(0)
  expect(await bondStroke(page, 0)).toBe(beforeA)

  await panel.getByRole('button', { name: '取消', exact: true }).click()
  await page.getByRole('tab').first().locator('.document-tab-name').click()
  await expectActiveEditor(page, 0)
  await expect.poll(() => bondStroke(page, 0)).toBe(beforeA)
  expect(await ket(page)).toBe(before)
  expect(await bondStroke(page, 1)).toBe(beforeB)
})

test('区域高亮只预览时保存不写入文件，取消重开仍保留先前已应用的高亮', async ({}, info) => {
  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CC.CC'))
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await selectAtoms(page, [0])

  let panel = await openColorPanel(page)
  await panel.getByRole('button', { name: '区域高亮', exact: true }).click()
  await panel.getByRole('button', { name: '颜色 #16803A', exact: true }).click()
  await panel.getByRole('button', { name: '应用颜色', exact: true }).click()
  await expect.poll(() => page.locator('.editor-tab-content.active .mold-visual-glow').count()).toBe(1)
  expect(await glowFill(page)).toBe(GREEN)

  // 再次打开只预览红色，不应用，直接保存。
  await selectAtoms(page, [0])
  panel = await openColorPanel(page)
  await panel.getByRole('button', { name: '区域高亮', exact: true }).click()
  await panel.getByRole('button', { name: '颜色 #E2001A', exact: true }).click()
  await expect.poll(() => glowFill(page)).toBe(RED)
  const saved = info.outputPath('preview-highlight.mold')
  await saveMold(page, app, saved)
  const styling = await storedStyling(saved)
  expect(styling?.highlights).toEqual([{ atoms: [0], color: '#16803A', kind: 'glow' }])

  await panel.getByRole('button', { name: '取消', exact: true }).click()
  await openSavedCopy(page, app, saved)
  await expect.poll(() => page.locator('.editor-tab-content.active .mold-visual-glow').count()).toBe(1)
  expect(await glowFill(page)).toBe(GREEN)
})

test('本体颜色只预览时保存不写入文件，取消重开保持原色', async ({}, info) => {
  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CC.CC'))
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await selectBonds(page, [0])
  const before = await bondStroke(page, 0)
  const panel = await openColorPanel(page)
  await panel.getByRole('button', { name: '颜色 #1A73E8', exact: true }).click()
  await expect.poll(() => bondStroke(page, 0)).toBe(BLUE)
  const saved = info.outputPath('preview-color.mold')
  await saveMold(page, app, saved)
  const styling = await storedStyling(saved)
  expect(styling?.colorOverrides?.[0]?.bonds ?? {}).toEqual({})
  await panel.getByRole('button', { name: '取消', exact: true }).click()
  await openSavedCopy(page, app, saved)
  expect(await bondStroke(page, 0)).toBe(before)
})

test('填充环只预览时保存不写入文件，取消重开没有环填充', async ({}, info) => {
  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1.c1ccccc1'))
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await selectAtoms(page, [0])
  const panel = await openColorPanel(page)
  await panel.getByRole('button', { name: '填充环', exact: true }).click()
  await panel.getByRole('button', { name: '颜色 #E2001A', exact: true }).click()
  await expect.poll(() => page.locator('.editor-tab-content.active .mold-ring-fill').count()).toBe(1)
  const saved = info.outputPath('preview-ring.mold')
  await saveMold(page, app, saved)
  const styling = await storedStyling(saved)
  expect(styling?.highlights ?? []).toEqual([])
  await panel.getByRole('button', { name: '取消', exact: true }).click()
  await openSavedCopy(page, app, saved)
  await expect(page.locator('.editor-tab-content.active .mold-ring-fill')).toHaveCount(0)
})

test('样式设计替换试色面板时撤销未确认的高亮，保留上次应用的颜色', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CC.CC'))
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  const preview = async (color: string) => {
    await selectAtoms(page, [0])
    const panel = await openColorPanel(page)
    await panel.getByRole('button', { name: '区域高亮', exact: true }).click()
    await panel.getByRole('button', { name: `颜色 ${color}`, exact: true }).click()
    return panel
  }
  const green = await preview('#16803A')
  await green.getByRole('button', { name: '应用颜色', exact: true }).click()
  await expect.poll(() => glowFill(page)).toBe(GREEN)
  const red = await preview('#E2001A')
  await expect.poll(() => glowFill(page)).toBe(RED)
  await page.locator('.command-pinned [data-toolbar-trigger="tools.styles"]').click()
  await expect(page.getByRole('dialog', { name: '样式设计', exact: true })).toBeVisible()
  await expect(red).toHaveCount(0)
  await expect.poll(() => glowFill(page)).toBe(GREEN)
  await page.getByRole('dialog', { name: '样式设计' }).getByRole('button', { name: '取消', exact: true }).click()
  await expect.poll(() => glowFill(page)).toBe(GREEN)
})

test('Esc、关闭按钮与切稿都会撤掉试色预览，先前应用的高亮保留', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CC.CC'))
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await selectAtoms(page, [0])
  let panel = await openColorPanel(page)
  await panel.getByRole('button', { name: '区域高亮', exact: true }).click()
  await panel.getByRole('button', { name: '颜色 #16803A', exact: true }).click()
  await panel.getByRole('button', { name: '应用颜色', exact: true }).click()
  await expect.poll(() => glowFill(page)).toBe(GREEN)

  await selectAtoms(page, [0])
  panel = await openColorPanel(page)
  await panel.getByRole('button', { name: '区域高亮', exact: true }).click()
  await panel.getByRole('button', { name: '颜色 #E2001A', exact: true }).click()
  await expect.poll(() => glowFill(page)).toBe(RED)
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  await expect.poll(() => glowFill(page)).toBe(GREEN)

  await selectAtoms(page, [0])
  panel = await openColorPanel(page)
  await panel.getByRole('button', { name: '区域高亮', exact: true }).click()
  await panel.getByRole('button', { name: '颜色 #E2001A', exact: true }).click()
  await panel.getByTestId('close-window-button').click()
  await expect.poll(() => glowFill(page)).toBe(GREEN)

  await selectAtoms(page, [0])
  panel = await openColorPanel(page)
  await panel.getByRole('button', { name: '区域高亮', exact: true }).click()
  await panel.getByRole('button', { name: '颜色 #E2001A', exact: true }).click()
  await page.getByTestId('new-document-tab').click()
  await expectActiveEditor(page, 1)
  await expect(page.locator('.editor-tab-content.active .mold-visual-glow')).toHaveCount(0)
  await page.getByRole('tab').first().locator('.document-tab-name').click()
  await expectActiveEditor(page, 0)
  await expect.poll(() => glowFill(page)).toBe(GREEN)
})
