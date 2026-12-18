import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { strFromU8, unzipSync } from 'fflate'
import { clearInitialPlateSpots, closeApps, launchApp } from './helpers'
import { exportSvg, openFile, saveMold } from './helpers/documentStyle'

test.afterEach(closeApps)

const plateState = (page: Page) => page.evaluate(() => {
  const node = document.querySelector<SVGGElement>('[data-plate-id]')
  return {
    id: node?.getAttribute('data-plate-id') ?? null,
    x: Number(node?.getAttribute('data-plate-x')),
    y: Number(node?.getAttribute('data-plate-y')),
    width: Number(node?.getAttribute('data-plate-width')),
    height: Number(node?.getAttribute('data-plate-height')),
    columns: Number(node?.getAttribute('data-plate-columns')),
    box: node?.querySelector('rect.tlc-plate')?.getBoundingClientRect().toJSON() ?? null,
  }
})

const spots = (page: Page) => page.evaluate(() => [...document.querySelectorAll<SVGGElement>('[data-spot-id]')].map((node) => ({
  id: node.getAttribute('data-spot-id'),
  lane: Number(node.getAttribute('data-lane-index')),
  rf: Number(node.getAttribute('data-rf')),
})))

const readMold = async (file: string) => {
  const files = unzipSync(new Uint8Array(await readFile(file)))
  return {
    graphics: files['graphics.json'] ? JSON.parse(strFromU8(files['graphics.json'])) as { plates: Array<Record<string, unknown>>; brackets: unknown[] } : null,
    files,
  }
}

test('F-052 正方板四列自带基线点，点下读数与逐列名称随原生稿和导出保留', async ({}, info) => {
  const { page, app } = await launchApp()
  const canvas = (await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').boundingBox())!
  await page.getByTestId('mold-template-exp').click()
  await page.mouse.move(canvas.x + 270, canvas.y + 170)
  await page.mouse.down()
  await page.mouse.move(canvas.x + 510, canvas.y + 410, { steps: 6 })
  await expect(page.getByTestId('tlc-aspect-preview')).toHaveAttribute('data-columns', '4')
  await page.mouse.up()
  await expect(page.locator('.tlc-spot-rf')).toHaveText(['0.00', '0.00', '0.00', '0.00'])
  const initial = await spots(page)
  expect(initial.map(item => item.lane)).toEqual([0, 1, 2, 3])
  const label = page.locator('.tlc-spot-rf').first()
  const dot = page.locator('.tlc-spot').first()
  const box = (await dot.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - 84, { steps: 4 })
  await expect(label).toHaveText('0.50')
  await page.mouse.up()
  const moved = (await dot.boundingBox())!
  const number = (await label.boundingBox())!
  expect(number.y).toBeGreaterThan(moved.y + moved.height)
  expect(Math.abs(number.x + number.width / 2 - moved.x - moved.width / 2)).toBeLessThan(1)
  expect((await spots(page)).slice(1)).toEqual(initial.slice(1))
  const names = page.locator('g.tlc-lane-name')
  const input = page.locator('.tlc-name-input')
  for (const [index, name] of ['苯', '乙醇', 'C & O'].entries()) {
    await names.nth(index).click()
    await input.fill(name)
    await input.press(index === 2 ? 'Escape' : 'Enter')
  }
  await expect(names.nth(1).locator('text')).toHaveText('乙醇')
  await expect(names.nth(2).locator('text')).toHaveText('名称')
  await page.keyboard.press('Control+z')
  await expect(names.nth(1).locator('text')).toHaveText('名称')
  await page.keyboard.press('Control+y')
  await expect(names.nth(1).locator('text')).toHaveText('乙醇')
  await page.screenshot({ path: info.outputPath('four-lanes.png') })
  const file = info.outputPath('four-lanes.mold')
  await saveMold(page, app, file)
  await page.locator('.document-tab.active .document-tab-close').click()
  await openFile(page, app, file)
  await expect(names.nth(0).locator('text')).toHaveText('苯')
  await expect(names.nth(1).locator('text')).toHaveText('乙醇')
  await expect(label).toHaveText('0.50')
  expect((await spots(page)).map(item => item.id)).toEqual(initial.map(item => item.id))
  const exported = await exportSvg(page, app, info.outputPath('four-lanes.svg'))
  expect(exported).toContain('乙醇')
  expect(exported).toContain('苯')
  expect(exported).not.toContain('名称')
  expect(exported).toContain('0.50')
})

const addSpotAt = async (page: Page, laneFraction: number, rf: number) => {
  const rect = page.locator('[data-plate-id] rect.tlc-plate')
  const box = (await rect.boundingBox())!
  await rect.click({ position: { x: box.width * laneFraction, y: box.height * (0.78 - rf * 0.70) }, modifiers: ['Alt'] })
  await page.waitForTimeout(250)
}

const dragSpot = async (page: Page, index: number, dy: number) => {
  const spot = page.locator('[data-spot-id]').nth(index).locator('circle.tlc-spot-hit')
  const box = (await spot.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + dy, { steps: 8 })
  await page.mouse.up()
  await page.waitForTimeout(300)
}

test('纯鼠标拖动改变长宽比并在落板前看到列数', async ({}, info) => {
  const { page, app } = await launchApp()
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const cb = (await canvas.boundingBox())!
  await page.locator('.left-tool-panel').getByTestId('mold-template-exp').click({ delay: 550 })
  await page.getByTestId('experimental-category-tlc').click()
  const tile = page.getByTestId('experimental-tlc-plate')
  const tb = (await tile.boundingBox())!
  await page.mouse.move(tb.x + tb.width / 2, tb.y + tb.height / 2)
  await page.mouse.down()
  const preview = page.getByTestId('tlc-aspect-preview')
  await page.mouse.move(cb.x + 250, cb.y + 250)
  const first = { columns: await preview.getAttribute('data-columns'), width: await preview.getAttribute('data-width'), height: await preview.getAttribute('data-height') }
  await page.mouse.move(cb.x + 560, cb.y + 280, { steps: 6 })
  const wide = { columns: await preview.getAttribute('data-columns'), width: await preview.getAttribute('data-width'), height: await preview.getAttribute('data-height') }
  await page.mouse.move(cb.x + 420, cb.y + 520, { steps: 6 })
  const tall = { columns: await preview.getAttribute('data-columns'), width: await preview.getAttribute('data-width'), height: await preview.getAttribute('data-height') }
  await page.mouse.move(cb.x + 430, cb.y + 430, { steps: 4 })
  const finalPreview = { columns: await preview.getAttribute('data-columns'), width: await preview.getAttribute('data-width'), height: await preview.getAttribute('data-height') }
  await page.screenshot({ path: info.outputPath('mouse-sizing.png') })
  expect(new Set([first.columns, wide.columns, tall.columns, finalPreview.columns]).size).toBeGreaterThan(1)
  expect(finalPreview.columns).toBe('4')
  await page.mouse.up()
  await page.waitForTimeout(350)
  const placed = await plateState(page)
  expect(placed.columns).toBe(4)
  expect(placed.width).toBeCloseTo(Number(finalPreview.width), 2)
  expect(placed.height).toBeCloseTo(Number(finalPreview.height), 2)
  await writeFile(info.outputPath('mouse-sizing.json'), JSON.stringify({ first, wide, tall, finalPreview, placed }, null, 2))
  const saved = info.outputPath('mouse-sized.mold')
  await saveMold(page, app, saved)
})

test('英文模式的拖动提示、比例和列数使用英文目录', async ({}, info) => {
  let { page, app } = await launchApp()
  await page.locator('.menu-hamburger').click()
  await page.getByTestId('menu-group-language').click()
  await page.getByTestId('menu-language-en').click()
  await page.locator('.menu-hamburger').click()
  if (app) {
    await closeApps()
    ;({ page, app } = await launchApp())
  } else {
    await page.reload()
  }
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const cb = (await canvas.boundingBox())!
  await page.getByTestId('mold-template-exp').click({ delay: 550 })
  await page.getByTestId('experimental-category-tlc').click()
  const tile = page.getByTestId('experimental-tlc-plate')
  const tb = (await tile.boundingBox())!
  await page.mouse.move(tb.x + tb.width / 2, tb.y + tb.height / 2)
  await page.mouse.down()
  await page.mouse.move(cb.x + 250, cb.y + 250)
  await page.mouse.move(cb.x + 430, cb.y + 430, { steps: 4 })
  const preview = page.getByTestId('tlc-aspect-preview')
  await expect(preview).toContainText('lanes')
  await expect(preview).not.toContainText('列')
  await page.screenshot({ path: info.outputPath('english-preview.png') })
  await page.mouse.up()
})

test('落板前改变宽高比与列数，落板后多列斑点可拖动删除并保存重开', async ({}, info) => {
  const { page, app } = await launchApp()
  await page.locator('.left-tool-panel').getByTestId('mold-template-exp').click({ delay: 550 })
  await page.getByTestId('experimental-category-tlc').click()
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const cb = (await canvas.boundingBox())!
  const tile = page.getByTestId('experimental-tlc-plate')
  const tb = (await tile.boundingBox())!
  await page.mouse.move(tb.x + tb.width / 2, tb.y + tb.height / 2)
  await page.mouse.down()
  await page.mouse.move(cb.x + 650, cb.y + 420)
  await expect(page.getByTestId('tlc-aspect-preview')).toHaveAttribute('data-columns', '1')
  await page.mouse.wheel(0, 100)
  await expect(page.getByTestId('tlc-aspect-preview')).toHaveAttribute('data-columns', '2')
  await expect(page.getByTestId('tlc-aspect-preview')).toHaveAttribute('data-preset', '1x2')
  await page.keyboard.press(']')
  await expect(page.getByTestId('tlc-aspect-preview')).toHaveAttribute('data-columns', '3')
  await page.keyboard.press('[')
  await expect(page.getByTestId('tlc-aspect-preview')).toHaveAttribute('data-columns', '2')
  await page.mouse.up()
  await page.waitForTimeout(400)
  const plate = await plateState(page)
  expect(plate.columns).toBe(2)
  expect(plate.width).toBeCloseTo(1.6)
  expect(plate.height).toBeCloseTo(3.2)

  await clearInitialPlateSpots(page)
  await addSpotAt(page, 0.25, 0.5)
  await addSpotAt(page, 0.25, 0.25)
  await addSpotAt(page, 0.75, 0.7)
  const initialSpots = await spots(page)
  expect(initialSpots.map((spot) => spot.lane)).toEqual([0, 0, 1])
  expect(initialSpots[0].rf).toBeCloseTo(0.5, 1)
  expect(initialSpots[1].rf).toBeCloseTo(0.25, 1)
  expect(initialSpots[2].rf).toBeCloseTo(0.7, 1)

  const beforeDrag = await spots(page)
  await dragSpot(page, 0, -40)
  const dragged = await spots(page)
  expect(dragged[0].rf).toBeGreaterThan(beforeDrag[0].rf)
  expect(dragged[1].rf).toBeCloseTo(beforeDrag[1].rf, 4)
  expect(dragged[2].rf).toBeCloseTo(beforeDrag[2].rf, 4)
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(300)
  expect((await spots(page))[0].rf).toBeCloseTo(beforeDrag[0].rf, 3)
  await page.keyboard.press('Control+y')
  await page.waitForTimeout(300)
  expect((await spots(page))[0].rf).toBeCloseTo(dragged[0].rf, 3)

  const b = page.locator('[data-spot-id]').nth(1).locator('circle.tlc-spot-hit')
  await b.click()
  await page.keyboard.press('Delete')
  await page.waitForTimeout(300)
  expect(await page.locator('[data-spot-id]').count()).toBe(2)
  expect((await spots(page)).map((spot) => spot.lane)).toEqual([0, 1])
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(300)
  expect(await page.locator('[data-spot-id]').count()).toBe(3)
  await page.keyboard.press('Control+y')
  await page.waitForTimeout(300)
  expect(await page.locator('[data-spot-id]').count()).toBe(2)

  const rfAtNormal = await spots(page)
  await page.evaluate(() => window.ketcher!.editor.zoom(2))
  await page.waitForTimeout(400)
  const rfAtZoom = await spots(page)
  expect(rfAtZoom.map((spot) => spot.rf)).toEqual(rfAtNormal.map((spot) => spot.rf))

  const saved = info.outputPath('tlc-spots.mold')
  await saveMold(page, app, saved)
  const first = await readMold(saved)
  expect(first.graphics?.plates[0]?.columns).toBe(2)
  const lanes = first.graphics?.plates[0]?.lanes as Array<{ spots: Array<{ id: string; rf: number }> }>
  expect(lanes).toHaveLength(2)
  expect(lanes[0].spots).toHaveLength(1)
  expect(lanes[1].spots).toHaveLength(1)
  const ids = lanes.flatMap((lane) => lane.spots.map((spot) => spot.id))

  await page.locator('.document-tab.active .document-tab-close').click()
  await page.waitForTimeout(300)
  await openFile(page, app, saved)
  await page.waitForTimeout(400)
  expect((await spots(page)).map((spot) => spot.id)).toEqual(ids)
  await dragSpot(page, 1, 25)
  const moved = await spots(page)
  const movedFile = info.outputPath('tlc-spots-moved.mold')
  await saveMold(page, app, movedFile, /^另存为/)
  await page.locator('.document-tab.active .document-tab-close').click()
  await page.waitForTimeout(300)
  await openFile(page, app, movedFile)
  await page.waitForTimeout(400)
  const reopened = await spots(page)
  expect(reopened.map((spot) => spot.id)).toEqual(ids)
  expect(reopened[1].rf).toBeCloseTo(moved[1].rf, 3)
  const svg = info.outputPath('tlc-spots.svg')
  await exportSvg(page, app, svg)
  expect(await readFile(svg, 'utf8')).toContain('tlc-spot')
})

test('分子选区 SVG 排除板与斑点，整图 SVG 包含它们', async ({}, info) => {
  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const cb = (await canvas.boundingBox())!
  await page.locator('.left-tool-panel').getByTestId('mold-template-exp').click({ delay: 550 })
  await page.getByTestId('experimental-category-tlc').click()
  const tile = page.getByTestId('experimental-tlc-plate')
  const tb = (await tile.boundingBox())!
  await page.mouse.move(tb.x + tb.width / 2, tb.y + tb.height / 2)
  await page.mouse.down()
  await page.mouse.move(cb.x + 650, cb.y + 420, { steps: 6 })
  await page.mouse.up()
  await page.waitForTimeout(350)
  await addSpotAt(page, 0.5, 0.5)
  await page.evaluate(() => window.ketcher!.editor.selection({ atoms: [0, 1, 2, 3, 4, 5], bonds: [0, 1, 2, 3, 4, 5] }))
  const selection = await exportSvg(page, app, info.outputPath('selection.svg'))
  expect(selection).not.toContain('tlc-plate')
  expect(selection).not.toContain('tlc-spot')
  await page.evaluate(() => window.ketcher!.editor.selection(null))
  const whole = await exportSvg(page, app, info.outputPath('whole.svg'))
  expect(whole).toContain('tlc-plate')
  expect(whole).toContain('tlc-spot')
})

test('打开旧最小板后仍可加点，空板默认一列', async ({}, info) => {
  const { page, app } = await launchApp()
  const source = path.resolve('tests/fixtures/minimal-tlc.mold')
  await openFile(page, app, source)
  await page.waitForTimeout(400)
  const plate = await plateState(page)
  expect(plate.id).toBeTruthy()
  expect(plate.columns).toBe(1)
  expect(await spots(page)).toEqual([])
  await addSpotAt(page, 0.5, 0.5)
  expect(await page.locator('[data-spot-id]').count()).toBe(1)
  expect((await spots(page))[0].rf).toBeCloseTo(0.5, 1)
  const saved = info.outputPath('old-minimal-with-spot.mold')
  await saveMold(page, app, saved, /^另存为/)
  const read = await readMold(saved)
  expect((read.graphics?.plates[0]?.lanes as Array<{ spots: unknown[] }>)[0].spots).toHaveLength(1)
})

test('两线重合的退化板不产生非法 Rf', async () => {
  const { plateRfFromY } = await import('../../packages/core/src/services/document/graphics')
  const plate = { id: 'degenerate', kind: 'tlc' as const, x: 0, y: 0, width: 2, height: 0 }
  expect(plateRfFromY(plate, 0)).toBeNull()
})

test('同稿两列色谱与两个烧瓶分别编辑、撤销并重开', async ({}, info) => {
  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const bounds = (await canvas.boundingBox())!
  const entry = page.getByTestId('mold-template-exp')
  const dragTile = async (tile: string, x: number, y: number) => {
    const b = (await page.getByTestId(tile).boundingBox())!
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
    await page.mouse.down()
    await page.mouse.move(bounds.x + x, bounds.y + y)
  }

  await entry.click({ delay: 550 })
  await page.getByTestId('experimental-category-tlc').click()
  await dragTile('experimental-tlc-plate', 460, 260)
  await page.mouse.wheel(0, 100)
  const preview = page.getByTestId('tlc-aspect-preview')
  await expect(preview).toHaveAttribute('data-columns', '2')
  await page.mouse.move(bounds.x + 520, bounds.y + 275)
  const ghost = (await preview.boundingBox())!
  expect(Math.abs(ghost.x + ghost.width / 2 - bounds.x - 520)).toBeLessThan(2)
  await page.mouse.up()
  await expect(page.locator('[data-plate-columns="2"]')).toBeVisible()
  await clearInitialPlateSpots(page)
  await addSpotAt(page, 0.25, 0.50)
  await addSpotAt(page, 0.25, 0.25)
  await addSpotAt(page, 0.75, 0.70)
  const original = await spots(page)
  expect(original.map(s => s.lane)).toEqual([0, 0, 1])

  const flasks = page.locator('[data-equipment-kind="round-bottom-flask"]')
  for (const [index, x] of [650, 850].entries()) {
    await entry.click({ delay: 550 })
    await page.getByTestId('experimental-category-equipment').click()
    await dragTile('experimental-equipment-round-bottom-flask', x, 400)
    await page.mouse.up()
    await expect(flasks).toHaveCount(index + 1)
  }
  const artworkIds = await flasks.locator('.equipment-body [id]').evaluateAll(nodes => nodes.map(n => n.id))
  expect(artworkIds.length).toBeGreaterThan(2)
  expect(new Set(artworkIds).size).toBe(artworkIds.length)
  const ids = await flasks.evaluateAll(nodes => nodes.map(n => n.getAttribute('data-equipment-id')))
  await flasks.first().locator('.equipment-body').click()
  await page.locator('[data-equipment-handle="rotate"]').click()
  await expect(flasks.first()).toHaveAttribute('data-equipment-angle', '15')
  await dragSpot(page, 0, -12)
  const after = await spots(page)
  expect(after[0].rf).toBeGreaterThan(original[0].rf)
  expect(after.slice(1)).toEqual(original.slice(1))
  await page.keyboard.press('Control+z')
  await expect.poll(() => spots(page)).toEqual(original)
  await expect(flasks.first()).toHaveAttribute('data-equipment-angle', '15')
  await page.keyboard.press('Control+z')
  await expect(flasks.first()).toHaveAttribute('data-equipment-angle', '0')
  await page.keyboard.press('Control+y')
  await expect(flasks.first()).toHaveAttribute('data-equipment-angle', '15')
  await page.keyboard.press('Control+y')
  await expect.poll(() => spots(page)).toEqual(after)
  const saved = info.outputPath('mixed-two-flasks-tlc.mold')
  await saveMold(page, app, saved)
  await page.locator('.document-tab.active .document-tab-close').click()
  await openFile(page, app, saved)
  await expect(flasks).toHaveCount(2)
  expect(await flasks.evaluateAll(nodes => nodes.map(n => n.getAttribute('data-equipment-id')))).toEqual(ids)
  await expect(flasks.first()).toHaveAttribute('data-equipment-angle', '15')
  await expect(flasks.last()).toHaveAttribute('data-equipment-angle', '0')
  expect(await spots(page)).toEqual(after)
  const svg = await exportSvg(page, app, info.outputPath('mixed-two-flasks-tlc.svg'))
  const exported = await page.evaluate(source => {
    const doc = new DOMParser().parseFromString(source, 'image/svg+xml')
    return {
      flasks: doc.querySelectorAll('[data-equipment-kind="round-bottom-flask"]').length,
      spots: doc.querySelectorAll('.tlc-spot').length,
      bonds: new Set(Array.from(doc.querySelectorAll('[data-bondid]'), n => n.getAttribute('data-bondid'))).size,
    }
  }, svg)
  expect(exported).toEqual({ flasks: 2, spots: 3, bonds: 6 })
})


test('拖板时方括号只切换色谱预设，已选器材角度保持', async ({}, info) => {
  const { page, app } = await launchApp()
  const source = info.outputPath('equipment-for-preset.mold')
  await writeFile(source, await readFile(path.resolve('tests/fixtures/equipment/equipment.mold')))
  await openFile(page, app, source)
  const flask = page.locator('[data-equipment-kind="round-bottom-flask"]')
  await page.locator('.left-tool-panel').getByTestId('mold-select-rectangle').click()
  await flask.locator('.equipment-body').click()
  await expect(flask).toHaveAttribute('data-equipment-selected', 'true')
  const original = await flask.getAttribute('data-equipment-angle')
  const cb = (await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').boundingBox())!
  await page.getByTestId('mold-template-exp').click({ delay: 550 })
  await page.getByTestId('experimental-category-tlc').click()
  const tile = (await page.getByTestId('experimental-tlc-plate').boundingBox())!
  await page.mouse.move(tile.x + tile.width / 2, tile.y + tile.height / 2)
  await page.mouse.down()
  await page.mouse.move(cb.x + 500, cb.y + 230)
  await page.keyboard.press(']')
  await expect(page.getByTestId('tlc-aspect-preview')).toHaveAttribute('data-columns', '2')
  await page.keyboard.press('Escape')
  await page.mouse.up()
  expect(await page.locator('[data-plate-id]').count()).toBe(0)
  expect(await flask.getAttribute('data-equipment-angle')).toBe(original)
  expect((await page.title()).startsWith('*')).toBe(false)
})
