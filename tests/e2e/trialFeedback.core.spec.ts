import { test, expect, type Page } from '@playwright/test'
import { closeApps, expectStructure, launchApp } from './helpers'

test.afterEach(closeApps)

async function point(page: Page, index: number) {
  return page.evaluate(i => {
    const { render } = window.ketcher!.editor
    const pos = [...window.ketcher!.editor.struct().atoms.values()][i].pp
    const rect = render.clientArea.getBoundingClientRect()
    return {
      x: rect.left + (pos.x * render.options.microModeScale - render.viewBox.minX) * render.options.zoom,
      y: rect.top + (pos.y * render.options.microModeScale - render.viewBox.minY) * render.options.zoom,
    }
  }, index)
}

test('画布工具、改键冲突、持久化和恢复', async () => {
  const { page, app } = await launchApp()
  if (app) {
    const sizes = await page.locator('.window-controls button').evaluateAll(buttons => buttons.map(button => {
      const icon = button.querySelector('svg')!.getBoundingClientRect()
      const box = button.getBoundingClientRect()
      return [box.width, box.height, icon.width, icon.height, icon.x - box.x, icon.y - box.y]
    }))
    expect(sizes).toEqual(Array(3).fill([46,42,14,14,16,14]))
  }
  const checkTool = async (key: string, id: string) => {
    await page.keyboard.press(key)
    await expect(page.locator('.left-tool-panel').getByTestId('mold-' + id)).toHaveClass(/tool-active/)
  }
  await checkTool('x','bonds')
  await checkTool('e','reaction-arrow-open-angle')
  await checkTool('a','template-0')
  await checkTool('x','bonds')
  await checkTool('j','template-0')
  const open = async () => {
    await page.getByRole('button', { name: '≡ 菜单' }).click()
    await page.locator('.menu-primary').getByRole('button', { name: '帮助' }).click()
    await page.locator('.menu-command-list').getByRole('button', { name: '快捷键一览' }).click()
    await page.getByRole('button', { name: '画布工具' }).click()
  }
  await open()
  const input = page.locator('[data-hotkey="canvas.bond.single.0"]')
  await input.click()
  await input.press('e')
  await expect(page.getByRole('alert')).toContainText('反应箭头')
  await input.press('r')
  await expect(input).toHaveValue('R')
  await page.getByRole('button', { name: '保存快捷键' }).click()
  await page.reload()
  await expect(page.getByTestId('editor-status')).toHaveText(/编辑器已就绪/, { timeout: 30000 })
  await checkTool('r','bonds')
  await open()
  await page.getByRole('button', { name: '恢复全部默认' }).click()
  await page.getByRole('button', { name: '保存快捷键' }).click()
  await checkTool('e','reaction-arrow-open-angle')
  await checkTool('x','bonds')
})

test('在原子上接苯环、改元素、延伸，在键上改键级与并环，均可撤销', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CC'))
  const first = await point(page, 0)
  const last = await point(page, 1)
  const atom = async () => { await page.mouse.move(last.x + 1,last.y); await page.mouse.move(last.x,last.y) }
  const bond = async () => page.mouse.move((first.x + last.x) / 2,(first.y + last.y) / 2)
  const undo = async () => {
    await page.keyboard.press('Control+z')
    await expectStructure(page, 2, 1)
  }
  await atom()
  await page.keyboard.press('o')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.get(1)?.label)).toBe('O')
  await undo()
  await atom()
  await page.keyboard.press('1')
  await expectStructure(page, 3, 2)
  await undo()
  await atom()
  await page.keyboard.press('a')
  await expectStructure(page, 7, 7)
  await undo()
  await atom()
  await page.keyboard.press('2')
  await expectStructure(page, 4, 3)
  await expect.poll(() => page.evaluate(() => [...window.ketcher!.editor.struct().atoms.values()].map(a => a.label).sort())).toEqual(['C','C','C','O'])
  await undo()
  await bond()
  await page.keyboard.press('2')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().bonds.get(0)?.type)).toBe(2)
  await undo()
  await bond()
  await page.keyboard.press('a')
  await expectStructure(page, 6, 6)
  await undo()
})

test('新增器材与咖啡因可搜索、放置', async () => {
  const { page } = await launchApp()
  await page.locator('.left-tool-panel').getByTestId('mold-template-exp').click({delay:550})
  await page.getByTestId('experimental-category-equipment').click()
  const panel = page.getByTestId('experimental-template-panel')
  await panel.getByRole('searchbox').fill('布氏漏斗')
  await expect(panel.locator('.experimental-equipment-tile')).toHaveCount(1)
  const tile = panel.getByTestId('experimental-equipment-buchner-funnel')
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  await tile.dragTo(canvas, { targetPosition: { x: 210, y: 160 } })
  await expect(page.locator('[data-equipment="buchner-funnel"]').first()).toBeVisible()
  await page.locator('.left-tool-panel').getByTestId('mold-template-lib').click()
  await page.getByTestId('template-search').fill('咖啡因')
  await page.getByTestId('template-select-md-caffeine').click()
  await expect(page.getByTestId('template-select-md-caffeine')).toHaveAttribute('data-template-selected', 'true')
  await canvas.click({position:{x:640,y:250}})
  await expect(page.getByTestId('template-panel')).toHaveCount(0)
  await expectStructure(page, 14, 15)
})

test('连续键入、官能团、电荷与选区快捷键', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CC'))
  const atom = async (index = 1) => {
    const last = await point(page,index)
    await page.mouse.move(last.x + 1,last.y)
    await page.mouse.move(last.x,last.y)
  }
  const undo = async () => page.keyboard.press('Control+z')
  await atom()
  await page.keyboard.press('1')
  await page.keyboard.press('o')
  await expectStructure(page,3,2)
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.get(2)?.label)).toBe('O')
  await undo()
  await undo()
  await expectStructure(page,2,1)
  for (const [key, atoms, bonds] of [['Shift+f',5,4],['Shift+n',4,3],['6',7,7],['Shift+p',7,7],['v',4,4],['y',8,7]] as const) {
    await atom()
    await page.keyboard.press(key)
    await expectStructure(page,atoms,bonds)
    await undo()
    await expectStructure(page,2,1)
  }
  await atom()
  await page.keyboard.press('Shift+Equal')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.get(1)?.charge)).toBe(1)
  await undo()
  await atom()
  await page.keyboard.press('Space')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.selection()?.atoms)).toHaveLength(2)
  const before = await point(page,1)
  await page.keyboard.press('Shift+ArrowRight')
  expect((await point(page,1)).x - before.x).toBeCloseTo(10,0)
  await undo()
  await page.evaluate(() => { window.ketcher!.editor.selection('all') })
  await page.keyboard.press('Control+ArrowRight')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().rxnArrows.size)).toBe(1)
  await undo()
  await page.evaluate(() => { window.ketcher!.editor.selection('all') })
  const original = await point(page,1)
  await page.keyboard.press('Alt+ArrowRight')
  expect(Math.abs((await point(page,1)).y - original.y)).toBeGreaterThan(1)
})
