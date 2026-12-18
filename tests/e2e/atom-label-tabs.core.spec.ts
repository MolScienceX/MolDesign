import { expect, test, type Page } from '@playwright/test'
import { closeApps, launchApp, waitForTabEditor } from './helpers'

test.afterEach(closeApps)

const waitForEditor = (page: Page, index: number) => waitForTabEditor(page, page.getByRole('tab').nth(index))

const labels = async (page: Page) => page.evaluate(() => {
  const struct = window.ketcher!.editor.struct()
  return [...struct.atoms.values()].map((atom) => atom.label)
})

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

// 程序化 DOM 点击切标签：不移动鼠标焦点，覆盖“切走时输入框未 blur 先提交”的竞态
const activateTabProgrammatically = (page: Page, index: number) => page.evaluate((i) => {
  document.querySelectorAll<HTMLElement>('.document-tab')[i]?.querySelector<HTMLButtonElement>('.document-tab-name')?.click()
}, index)

test('输入期间程序化切标签立即取消，不把 atom id 写进另一文档', async () => {
  const { page } = await launchApp()
  await waitForEditor(page, 0)
  // tab A：苯
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(6)

  // tab B：乙醇
  await page.getByTestId('new-document-tab').click()
  await waitForEditor(page, 1)
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await expect.poll(() => labels(page)).toEqual(['C', 'C', 'O'])

  // 回到 A 并打开原子输入
  await activateTabProgrammatically(page, 0)
  await waitForEditor(page, 0)
  await expect.poll(() => labels(page)).toEqual(['C', 'C', 'C', 'C', 'C', 'C'])
  const point = await atomScreen(page)
  await page.mouse.dblclick(point.x, point.y)
  await expect(page.getByTestId('atom-label-input')).toBeVisible()

  // 程序化切到 B：输入必须被立即取消
  await activateTabProgrammatically(page, 1)
  await expect(page.getByTestId('atom-label-input')).toHaveCount(0)
  await waitForEditor(page, 1)
  // B 结构不得被写入 N
  await expect.poll(() => labels(page)).toEqual(['C', 'C', 'O'])

  // 回到 A：A 仍为全 C
  await activateTabProgrammatically(page, 0)
  await waitForEditor(page, 0)
  await expect.poll(() => labels(page)).toEqual(['C', 'C', 'C', 'C', 'C', 'C'])
})

test('提交前硬校验：切走后即使有残留提交也不修改目标文档', async () => {
  const { page } = await launchApp()
  await waitForEditor(page, 0)
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(6)
  await page.getByTestId('new-document-tab').click()
  await waitForEditor(page, 1)
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await expect.poll(() => labels(page)).toEqual(['C', 'C', 'O'])

  await activateTabProgrammatically(page, 0)
  await waitForEditor(page, 0)
  const point = await atomScreen(page)
  await page.mouse.dblclick(point.x, point.y)
  const input = page.getByTestId('atom-label-input')
  await expect(input).toBeVisible()
  await input.fill('N')
  // 不 Enter，先程序化切走（取消 effect 会关输入），再补一个 Enter 验证没有提交
  await activateTabProgrammatically(page, 1)
  await expect(page.getByTestId('atom-label-input')).toHaveCount(0)
  await page.keyboard.press('Enter')
  await waitForEditor(page, 1)
  await expect.poll(() => labels(page)).toEqual(['C', 'C', 'O'])
  await activateTabProgrammatically(page, 0)
  await waitForEditor(page, 0)
  await expect.poll(() => labels(page)).toEqual(['C', 'C', 'C', 'C', 'C', 'C'])
})

test('右键“原子属性…”打开上游原生属性对话框', async () => {
  const { page } = await launchApp()
  await waitForEditor(page, 0)
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(6)
  const point = await atomScreen(page)
  await page.mouse.click(point.x, point.y, { button: 'right' })
  await page.locator('.context-menu').getByRole('menuitem', { name: '原子属性…' }).click()
  // 必须出现上游原生属性对话框，而不是自定义行内输入
  await expect(page.getByRole('dialog').filter({ hasText: '原子属性' })).toBeVisible()
  await expect(page.getByTestId('atom-label-input')).toHaveCount(0)
})
