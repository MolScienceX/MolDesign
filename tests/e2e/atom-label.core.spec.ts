import { copyFile } from 'node:fs/promises'
import { openFile, saveMold, exportSvg } from './helpers/documentStyle'
import { expect, test, type Page } from '@playwright/test'
import { closeApps, launchApp } from './helpers'

test.afterEach(closeApps)

const drawBenzene = async (page: Page) => {
  await page.locator('.left-tool-panel').getByTestId('mold-template-0').click()
  await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').click({ position: { x: 380, y: 260 } })
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(6)
}

const atomScreen = async (page: Page) => page.evaluate(() => {
  const struct = window.ketcher!.editor.struct()
  const atom = [...struct.atoms.values()][0]
  const render = window.ketcher!.editor.render
  const rect = render.clientArea.getBoundingClientRect()
  const canvas = { x: atom.pp.x * render.options.microModeScale, y: atom.pp.y * render.options.microModeScale }
  return {
    x: rect.left + (canvas.x - render.viewBox.minX) * render.options.zoom,
    y: rect.top + (canvas.y - render.viewBox.minY) * render.options.zoom,
  }
})

const atomLabel = async (page: Page) => page.evaluate(() => {
  const struct = window.ketcher!.editor.struct()
  return [...struct.atoms.values()][0]?.label ?? ''
})

const hasAtomLabel = async (page: Page, label: string) => page.evaluate((value) => {
  const struct = window.ketcher!.editor.struct()
  return [...struct.atoms.values()].some((atom) => atom.label === value)
}, label)

test('双击原子改标签为元素，撤销可恢复', async () => {
  const { page } = await launchApp()
  await drawBenzene(page)
  const point = await atomScreen(page)
  await page.mouse.dblclick(point.x, point.y)
  const input = page.getByTestId('atom-label-input')
  await expect(input).toBeVisible()
  await input.fill('N')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('atom-label-input')).toHaveCount(0)
  await expect.poll(() => atomLabel(page)).toBe('N')
  await page.keyboard.press('Control+z')
  await expect.poll(() => atomLabel(page)).toBe('C')
})

test('自定义标签可用并给出显示标签提示', async () => {
  const { page } = await launchApp()
  await drawBenzene(page)
  const point = await atomScreen(page)

  await page.mouse.dblclick(point.x, point.y)
  await page.getByTestId('atom-label-input').fill('Xx')
  await page.keyboard.press('Enter')
  await expect.poll(() => hasAtomLabel(page, 'Xx')).toBe(true)
  await expect(page.locator('[data-testid="toast"]')).toContainText('显示标签')
})

test('空白输入只关闭输入框，不产生修改', async () => {
  const { page } = await launchApp()
  await drawBenzene(page)
  const point = await atomScreen(page)
  await page.mouse.dblclick(point.x, point.y)
  await page.getByTestId('atom-label-input').fill('   ')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('atom-label-input')).toHaveCount(0)
  await expect.poll(() => atomLabel(page)).toBe('C')
})

test('原子属性右键菜单走原生入口，不被标签编辑抢走', async () => {
  const { page } = await launchApp()
  await drawBenzene(page)
  const point = await atomScreen(page)
  await page.mouse.click(point.x, point.y, { button: 'right' })
  const menu = page.locator('.context-menu')
  await expect(menu).toContainText('原子属性')
  await menu.getByRole('menuitem', { name: '原子属性…' }).click()
  // 原生属性框打开时，我们的行内输入不应出现
  await expect(page.getByTestId('atom-label-input')).toHaveCount(0)
})

test('文本工具编辑端基和该原子样式，单步撤销、SVG 与另存重开一致', async ({}, info) => {
  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CC'))
  const graph = () => page.evaluate(async () => {
    const ketcher = window.ketcher!
    const struct = ketcher.editor.struct()
    const properties = await ketcher.structService.calculate({ struct: await ketcher.getKet(), properties: ['gross', 'monoisotopic-mass'] })
    return { props: properties, elements: [...struct.atoms.values()].map(a => a.label), texts: struct.texts.size,
      bonds: [...struct.bonds.values()].map(b => [b.begin, b.end, b.type]) }
  })
  const before = await graph()
  const point = await atomScreen(page)
  await page.locator('.bottom-view-bar').getByTestId('mold-text').click()
  await page.mouse.click(point.x, point.y)
  const input = page.getByTestId('atom-label-input')
  await expect(input).toBeFocused()
  await expect(input).toHaveText('CH₃')
  await expect(page.locator('.inline-text-editor')).toHaveCount(0)
  const strip = page.getByTestId('atom-label-editor').getByTestId('text-format-toolbar')
  await expect(page.locator('[data-variant="float"]')).toHaveCount(1)
  await expect(strip.getByRole('combobox')).toHaveCount(1)
  await expect(strip.getByTestId('atom-label-color')).toBeVisible()
  await expect(strip.getByTestId('atom-label-underline')).toHaveCount(1)
  await input.fill('OH')
  await page.getByTestId('atom-label-font').selectOption('Times New Roman')
  await page.getByTestId('atom-label-underline').click()
  await page.getByTestId('atom-label-color').fill('#841f78')
  await page.getByTestId('atom-label-apply').click()
  await expect.poll(() => atomLabel(page)).toBe('O')
  const edited = await graph()
  expect(edited.bonds).toEqual(before.bonds)
  expect(edited.texts).toBe(0)
  expect(String(before.props.gross).replace(/\s/g, '')).toBe('C2H6')
  expect(String(edited.props.gross).replace(/\s/g, '')).toBe('CH4O')
  expect(Number(edited.props['monoisotopic-mass'])).toBeCloseTo(32.0262, 3)
  expect(edited.elements).toEqual(['O', 'C'])
  const oxygen = page.locator('[data-ketcher-editor]:visible [data-atom-id="0"]')
  await expect(oxygen).toHaveCSS('fill', 'rgb(132, 31, 120)')
  await expect(oxygen).toHaveCSS('text-decoration-line', 'underline')
  await page.keyboard.press('Control+z')
  await expect.poll(graph).toEqual(before)
  await page.keyboard.press('Control+y')
  await expect.poll(graph).toEqual(edited)
  // A style-only edit and cancel leave the authoritative chemistry unchanged.
  const updated = await atomScreen(page)
  await page.mouse.click(updated.x, updated.y)
  await page.getByTestId('atom-label-underline').click()
  await page.getByTestId('atom-label-apply').click()
  await expect(oxygen).toHaveCSS('text-decoration-line', 'none')
  expect(await graph()).toEqual(edited)
  await page.keyboard.press('Control+z')
  await expect(oxygen).toHaveCSS('text-decoration-line', 'underline')
  await page.mouse.click(updated.x, updated.y)
  await input.fill('NH₂')
  await page.keyboard.press('Escape')
  expect(await graph()).toEqual(edited)
  const svg = await exportSvg(page, app, info.outputPath('styled.svg'))
  const style = await page.evaluate(raw => {
    const doc = new DOMParser().parseFromString(raw, 'image/svg+xml')
    const text = doc.querySelector<SVGElement>('[data-atom-id="0"]')
    return [text?.style.fontFamily, text?.style.textDecoration, text?.style.fill]
  }, svg)
  expect(style[0]).toContain('Times New Roman')
  expect(style[1]).toBe('underline')
  expect(style[2]).toMatch(/132, 31, 120|#841f78/)
  const saved = info.outputPath('saved.mold'), reopened = info.outputPath('reopened.mold')
  await saveMold(page, app, saved)
  await copyFile(saved, reopened)
  await openFile(page, app, reopened)
  expect(await graph()).toEqual(edited)
  await expect(oxygen).toHaveCSS('fill', 'rgb(132, 31, 120)')
  await expect(oxygen).toHaveCSS('text-decoration-line', 'underline')
})
