import { expect, test } from '@playwright/test'
import { closeApps, launchApp } from './helpers'

test.afterEach(closeApps)

test('选择工具的触控长按复用画布菜单，拖动中止长按', async () => {
  const { page } = await launchApp()
  await page.getByTestId('mold-left-toolbar-buttons').getByTestId('mold-select-rectangle').click()
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const menu = page.locator('.context-menu')
  const box = await canvas.boundingBox()
  if (!box) throw new Error('画布尚未显示')
  const touch = { pointerId: 1, pointerType: 'touch', isPrimary: true, clientX: box.x + 90, clientY: box.y + 90 }
  await canvas.dispatchEvent('pointerdown', touch)
  await canvas.dispatchEvent('pointermove', { ...touch, clientX: touch.clientX + 30 })
  await page.waitForTimeout(650)
  await expect(menu).toHaveCount(0)
  await canvas.dispatchEvent('pointerup', touch)
  await canvas.dispatchEvent('pointerdown', touch)
  await expect(menu).toBeVisible()
  await canvas.dispatchEvent('pointerup', touch)
  await expect(menu.getByRole('menuitem').first()).toBeVisible()
})

const drawBenzene = async (page: import('@playwright/test').Page) => {
  await page.locator('.left-tool-panel').getByTestId('mold-template-0').click()
  await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').click({ position: { x: 380, y: 260 } })
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(6)
}

const modelToScreen = async (page: import('@playwright/test').Page, model: { x: number; y: number }) =>
  page.evaluate(({ x, y }) => {
    const render = window.ketcher!.editor.render
    const rect = render.clientArea.getBoundingClientRect()
    const canvas = { x: x * render.options.microModeScale, y: y * render.options.microModeScale }
    return {
      x: rect.left + (canvas.x - render.viewBox.minX) * render.options.zoom,
      y: rect.top + (canvas.y - render.viewBox.minY) * render.options.zoom,
    }
  }, model)

const selectionCenter = async (page: import('@playwright/test').Page) =>
  page.evaluate(() => {
    const struct = window.ketcher!.editor.struct()
    const selection = window.ketcher!.editor.selection() as { atoms?: number[] } | null
    const points = (selection?.atoms ?? []).flatMap((id) => {
      const atom = struct.atoms.get(id)
      return atom ? [atom.pp] : []
    })
    return {
      x: (Math.min(...points.map((point) => point.x)) + Math.max(...points.map((point) => point.x))) / 2,
      y: (Math.min(...points.map((point) => point.y)) + Math.max(...points.map((point) => point.y))) / 2,
      count: points.length,
    }
  })

test('原子、键与文本的右键菜单各自命中', async () => {
  const { page } = await launchApp()
  await drawBenzene(page)

  const atomPoint = await page.evaluate(() => {
    const struct = window.ketcher!.editor.struct()
    const atom = [...struct.atoms.values()][0]
    return atom ? { x: atom.pp.x, y: atom.pp.y } : null
  })
  if (!atomPoint) throw new Error('未找到原子')
  const atomScreen = await modelToScreen(page, atomPoint)
  await page.mouse.click(atomScreen.x, atomScreen.y, { button: 'right' })
  await expect(page.locator('.context-menu')).toContainText('原子属性')
  await page.keyboard.press('Escape')

  const bondPoint = await page.evaluate(() => {
    const struct = window.ketcher!.editor.struct()
    const bond = [...struct.bonds.values()][0]
    const begin = struct.atoms.get(bond.begin)!
    const end = struct.atoms.get(bond.end)!
    return { x: (begin.pp.x + end.pp.x) / 2, y: (begin.pp.y + end.pp.y) / 2 }
  })
  const bondScreen = await modelToScreen(page, bondPoint)
  await page.mouse.click(bondScreen.x, bondScreen.y, { button: 'right' })
  await expect(page.locator('.context-menu')).toContainText('键属性')
  await page.keyboard.press('Escape')

  await page.locator('.bottom-view-bar').getByTestId('mold-text').click()
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  await canvas.click({ position: { x: 600, y: 500 } })
  const editor = page.getByTestId('inline-text-editor')
  await expect(editor).toBeVisible()
  await editor.fill('CH3')
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().texts.size)).toBe(1)
  const textBox = await page.evaluate(() => {
    const element = [...document.querySelectorAll('text')].find((node) => node.getClientRects().length > 0 && node.textContent?.includes('CH3'))
    if (!element) return null
    const rect = element.getBoundingClientRect()
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
  })
  if (!textBox) throw new Error('未找到文本对象')
  await page.mouse.click(textBox.x, textBox.y, { button: 'right' })
  await expect(page.locator('.context-menu')).toContainText('编辑文字')
})

test('选区内空白处右键给出选区菜单', async () => {
  const { page } = await launchApp()
  await drawBenzene(page)
  await page.evaluate(() => window.ketcher!.editor.selection('all'))
  const center = await selectionCenter(page)
  expect(center.count).toBe(6)
  const screen = await modelToScreen(page, { x: center.x, y: center.y })
  await page.mouse.click(screen.x, screen.y, { button: 'right' })
  await expect(page.locator('.context-menu')).toBeVisible()
  await expect(page.locator('.context-menu')).toContainText('复制为')
})
