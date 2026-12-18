import { expect, test, type Locator } from '@playwright/test'
import { closeApps, launchApp } from './helpers'

test.afterEach(closeApps)

const hold = (button: Locator) => button.click({ delay: 550 })

test('F-051 左栏浮层只留图标，顶栏长按只展开、短点执行主命令', async ({}, info) => {
  const { page, app } = await launchApp()
  const pinned = page.locator('.command-pinned')
  for (const name of ['radical', 'bracket-square', 'rgroup-label', 'charge-minus']) {
    await hold(page.getByTestId('mold-' + name))
    const popup = page.locator('.tool-children-popover')
    await expect(popup).toBeVisible()
    expect((await popup.boundingBox())!.width).toBeLessThan(65)
    await expect(popup.locator('button > span')).toHaveCount(0)
    for (const item of await popup.getByRole('menuitem').all()) {
      const title = await item.getAttribute('title')
      expect(title).toBeTruthy()
      await expect(item).toHaveAccessibleName(title!)
    }
    await page.keyboard.press('Escape')
  }
  await hold(page.getByTestId('mold-reaction-arrow-open-angle'))
  const arrows = page.getByTestId('arrow-kind-popover')
  expect((await arrows.boundingBox())!.width).toBeLessThan(240)
  await arrows.screenshot({ path: info.outputPath('arrow-options.png') })
  await page.keyboard.press('Escape')
  const group = (id: string) => pinned.locator('[data-toolbar-trigger="' + id + '"]')
  const menu = pinned.locator('.toolbar-dropdown')
  for (const key of ['file.save', 'group.copy', 'group.nmr', 'group.arrange']) {
    const button = group(key)
    expect(await button.evaluate(el => getComputedStyle(el, '::after').clipPath)).toContain('polygon')
    await hold(button)
    await expect(menu).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)
  }
  await expect(group('file.save')).toHaveAttribute('data-primary-command', 'file.save')
  await expect(group('group.copy')).toHaveAttribute('data-primary-command', app ? 'edit.copyOffice' : 'edit.copy')
  const arrange = group('group.arrange')
  await arrange.press('ArrowDown')
  await menu.locator('[data-command-id="arrange.alignRight"]').click()
  await expect(arrange).toHaveAttribute('data-primary-command', 'arrange.alignRight')
  await arrange.click()
  await expect(menu).toHaveCount(0)
  await page.screenshot({path: info.outputPath('pinned.png')})
})

test('F-047 双列工具和展开菜单都不产生横轨，角标属于整个按钮', async () => {
  const { page } = await launchApp()
  const toolbar = page.getByTestId('mold-left-toolbar')
  const scroll = page.getByTestId('mold-left-toolbar-buttons')
  const button = page.getByTestId('mold-bracket-square')
  await expect(toolbar.locator('.tool-caret')).toHaveCount(0)
  await expect(toolbar.locator('.tool-options')).toHaveCount(7)
  for (const [width, height] of [[1440, 900], [1024, 700]]) {
    await page.setViewportSize({ width, height })
    const bounds = (await toolbar.boundingBox())!
    expect(bounds.width).toBeLessThan(96)
    await expect.poll(() => scroll.evaluate(s => [s.scrollWidth - s.clientWidth, s.scrollHeight - s.clientHeight])).toEqual([0, 0])
    const markers = await toolbar.locator('.tool-options').evaluateAll(nodes => nodes.map(el => {
      const marker = getComputedStyle(el, '::after')
      return [marker.clipPath, marker.pointerEvents, marker.right, marker.bottom]
    }))
    for (const [clip, pointer, right, bottom] of markers) {
      expect(clip).toContain('polygon')
      expect(pointer).toBe('none')
      expect([right, bottom]).toEqual(['2px', '2px'])
    }
    const b = (await button.boundingBox())!
    await page.mouse.click(b.x + b.width - 4, b.y + b.height - 4)
    await expect(toolbar).toHaveAttribute('data-active-tool', 'bracket.square')
    await expect(page.getByTestId('mold-bracket-round')).toHaveCount(0)
    await page.getByTestId('mold-bonds').click()
    await hold(button)
    await expect(toolbar).toHaveAttribute('data-active-tool', 'bond.single')
    const menu = (await page.locator('.tool-children-popover').boundingBox())!
    expect(menu.x).toBeGreaterThanOrEqual(bounds.x + bounds.width)
    expect(menu.y + menu.height).toBeLessThanOrEqual(height)
    expect(await scroll.evaluate(s => s.scrollWidth - s.clientWidth)).toBe(0)
    await page.keyboard.press('Escape')
    await expect(button).toBeFocused()
    await expect(toolbar).toHaveAttribute('data-active-tool', 'bond.single')
    await expect(page.getByTestId('mold-image')).toBeInViewport()
  }
})

test('F-047 长按换图标，短点复用，键盘能换回默认，重启恢复默认', async () => {
  test.setTimeout(120_000)
  const { page } = await launchApp()
  const left = page.getByTestId('mold-left-toolbar')
  for (const [tool, option, active, original] of [
    ['bracket-square', 'bracket-round', 'bracket.round', 'bracket-square-choice'],
    ['rgroup-label', 'group-me', 'template.custom.group-me', 'rgroup-choice'],
    ['charge-plus', 'charge-plus-plain', 'chargePlus.plain', 'charge-plus-circle'],
    ['charge-minus', 'charge-minus-radical', 'chargeMinus.radical', 'charge-minus-circle'],
    ['radical', 'lone-pair', 'radical.lonePair', 'radical-dot'],
  ]) {
    const button = page.getByTestId('mold-' + tool)
    const icon = await button.innerHTML()
    await hold(button)
    const optionButton = page.getByTestId('mold-' + option)
    const label = await optionButton.getAttribute('aria-label')
    expect(label).toBeTruthy()
    await optionButton.click()
    await expect(button).toHaveAttribute('aria-label', label!)
    expect(await button.innerHTML()).not.toBe(icon)
    await left.getByTestId('mold-select-rectangle').click()
    await button.click()
    await expect(left).toHaveAttribute('data-active-tool', active)
    await expect(button).toHaveClass(/tool-active/)
    await button.press('ArrowDown')
    await page.getByTestId('mold-' + original).click()
    expect(await button.innerHTML()).toBe(icon)
  }
  await hold(page.getByTestId('mold-bracket-square'))
  await page.getByTestId('mold-bracket-curly').click()
  await closeApps()
  const next = await launchApp()
  await expect(next.page.getByTestId('mold-bracket-square')).toHaveAttribute('data-tool-choice', 'bracket.square')
})

test('F-047 TLC 短点到画布绘制、图标直接拖入、长按只开分类，保持苯与历史', async ({}, info) => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  const entry = page.getByTestId('mold-template-exp')
  const panel = page.getByTestId('experimental-template-panel')
  const canvas = (await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').boundingBox())!
  const plates = page.locator('[data-plate-id]')
  const preview = page.getByTestId('tlc-aspect-preview')
  for (const direct of [false, true]) {
    const x = canvas.x + (direct ? 360 : 130)
    const y = canvas.y + 140
    const expected = direct ? 2 : 1
    if (direct) {
      await entry.hover()
      await page.mouse.down()
      await page.mouse.move(x, y)
    } else {
      await entry.click()
      await expect(page.getByTestId('mold-left-toolbar')).toHaveAttribute('data-active-tool', 'template.experimental')
      await expect(panel).toHaveCount(0)
      await page.mouse.move(x, y)
      await page.mouse.down()
    }
    await page.mouse.move(x + 160, y + 80, { steps: 5 })
    await expect(preview).toHaveAttribute('data-columns', '6')
    await page.mouse.move(x + 160, y + 160)
    await expect(preview).toHaveAttribute('data-columns', '4')
    await page.waitForTimeout(500)
    await expect(panel).toHaveCount(0)
    const ghost = (await preview.boundingBox())!
    await page.mouse.up()
    await expect(plates).toHaveCount(expected)
    await expect(plates.last()).toHaveAttribute('data-plate-columns', '4')
    const landed = (await plates.last().locator('rect').first().boundingBox())!
    expect(Math.abs(landed.x - ghost.x)).toBeLessThan(2)
    expect(Math.abs(landed.width - ghost.width)).toBeLessThan(2)
    await page.keyboard.press('Control+z')
    await expect(plates).toHaveCount(expected - 1)
    await page.keyboard.press('Control+y')
    await expect(plates).toHaveCount(expected)
  }
  await hold(entry)
  await expect(panel).toBeVisible()
  await page.getByTestId('experimental-category-equipment').click()
  await expect(panel.locator('.experimental-equipment-tile')).toHaveCount(30)
  await page.screenshot({ path: info.outputPath('tlc-equipment.png') })
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  await expect(entry).toHaveAttribute('aria-label', /TLC/)
  expect(await page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(6)
})

test('F-047 按住时取消、拖动取消和切稿迟到松手都不放置', async () => {
  const { page, app } = await launchApp()
  const entry = page.getByTestId('mold-template-exp')
  const plates = page.locator('[data-plate-id]')
  const panel = page.getByTestId('experimental-template-panel')
  for (const cancel of ['Escape', 'blur', 'pointercancel']) {
    await entry.hover()
    await page.mouse.down()
    if (cancel === 'Escape') await page.keyboard.press('Escape')
    else await page.evaluate(kind => {
      if (kind === 'blur') window.dispatchEvent(new Event('blur'))
      else window.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1 }))
    }, cancel)
    await page.waitForTimeout(500)
    await page.mouse.up()
    await expect(panel).toHaveCount(0)
    await expect(page.getByTestId('mold-left-toolbar')).not.toHaveAttribute('data-active-tool', 'template.experimental')
  }
  for (const direct of [false, true]) {
    if (direct) await entry.hover()
    else { await entry.click(); await page.mouse.move(260, 320) }
    await page.mouse.down()
    await page.mouse.move(510, 420)
    await expect(page.getByTestId('tlc-aspect-preview')).toBeVisible()
    await page.keyboard.press('Escape')
    await page.mouse.up()
    await expect(plates).toHaveCount(0)
  }
  if (app) {
    await page.keyboard.press('Control+n')
    await expect(page.locator('[data-ketcher-editor]')).toHaveCount(2)
    await entry.hover()
    await page.mouse.down()
    await page.mouse.move(440, 400)
    await expect(page.getByTestId('tlc-aspect-preview')).toBeVisible()
    await page.keyboard.press('Control+Tab')
    await expect(page.getByTestId('tlc-aspect-preview')).toHaveCount(0)
    await page.keyboard.press('Control+Tab')
    await page.mouse.up()
    await expect(plates).toHaveCount(0)
  }
})
