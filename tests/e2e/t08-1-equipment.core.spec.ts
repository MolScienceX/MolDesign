import { readFile } from 'node:fs/promises'
import { strFromU8, unzipSync } from 'fflate'
import { expect, test, type Page } from '@playwright/test'
import { closeApps, isBrowser, launchApp, closeTab, waitForTabEditor } from './helpers'
import { exportSvg, openFile, saveMold } from './helpers/documentStyle'

test.afterEach(closeApps)

const ALL_KINDS = [
  'beaker', 'erlenmeyer-flask', 'round-bottom-flask', 'test-tube', 'graduated-cylinder', 'funnel',
  'condenser', 'hotplate', 'separatory-funnel', 'dropping-funnel', 'three-neck-flask', 'distillation-head',
] as const

async function openEquipment(page: Page): Promise<void> {
  if (await page.getByTestId('experimental-equipment-grid').count()) return
  const category = page.getByTestId('experimental-category-equipment')
  if (!(await category.count())) {
    await page.locator('.left-tool-panel').getByTestId('mold-template-exp').click({ delay: 550 })
  }
  await page.getByTestId('experimental-category-equipment').click()
}

async function beginEquipmentDrag(page: Page, kind: string, x: number, y: number): Promise<void> {
  await openEquipment(page)
  const tile = page.getByTestId(`experimental-equipment-${kind}`)
  await tile.scrollIntoViewIfNeeded()
  const box = (await tile.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(x, y, { steps: 8 })
}

async function dropEquipment(page: Page, kind: string, x: number, y: number): Promise<void> {
  await openEquipment(page)
  const tile = page.getByTestId(`experimental-equipment-${kind}`)
  await tile.scrollIntoViewIfNeeded()
  const box = (await tile.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(x, y, { steps: 8 })
  await page.mouse.up()
  await page.waitForTimeout(300)
}

const state = (page: Page) => page.evaluate(() => {
  const node = document.querySelector<SVGGElement>('[data-equipment-id]')
  return {
    count: document.querySelectorAll('[data-equipment-id]').length,
    id: node?.getAttribute('data-equipment-id') ?? null,
    kind: node?.getAttribute('data-equipment-kind') ?? null,
    x: Number(node?.getAttribute('data-equipment-x')),
    y: Number(node?.getAttribute('data-equipment-y')),
    scale: Number(node?.getAttribute('data-equipment-scale')),
    angle: Number(node?.getAttribute('data-equipment-angle')),
  }
})

async function readGraphics(file: string) {
  const files = unzipSync(new Uint8Array(await readFile(file)))
  return files['graphics.json'] ? JSON.parse(strFromU8(files['graphics.json'])) as { equipment?: Array<{ id: string; kind: string; x: number; y: number; scale: number; angle?: number }>; plates?: unknown[] } : null
}

test('T08.1: place, select, move, scale, rotate and reopen two equipment items', async ({}, info) => {
  test.setTimeout(180_000)
  test.skip(isBrowser(), '桌面原生保存/重开路径')
  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  const canvas = (await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').boundingBox())!
  await openEquipment(page)
  await expect(page.locator('[data-testid^="experimental-equipment-"]')).toHaveCount(31) // 30 items + grid container
  await page.keyboard.press('Escape')
  await dropEquipment(page, 'round-bottom-flask', canvas.x + 420, canvas.y + 360)
  await dropEquipment(page, 'distillation-head', canvas.x + 540, canvas.y + 360)
  expect(await state(page)).toMatchObject({ count: 2, kind: 'round-bottom-flask' })
  expect(await page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(6)

  await page.locator('.left-tool-panel').getByTestId('mold-select-rectangle').click()
  let node = page.locator('[data-equipment-id]').first()
  let box = (await node.boundingBox())!
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await expect(node).toHaveAttribute('data-equipment-selected', 'true')
  const before = await state(page)
  const otherBefore = await page.locator('[data-equipment-id]').nth(1).evaluate((node) => ({
    x: node.getAttribute('data-equipment-x'),
    y: node.getAttribute('data-equipment-y'),
  }))
  expect(await page.locator('[data-equipment-id][data-equipment-selected="true"]').count()).toBe(1)
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + 50, box.y + box.height / 2 + 30, { steps: 6 })
  await page.mouse.up()
  await page.waitForTimeout(250)
  const moved = await state(page)
  expect(moved.x).not.toBe(before.x)
  expect(moved.y).not.toBe(before.y)
  expect(await page.locator('[data-equipment-id]').nth(1).evaluate((node) => ({
    x: node.getAttribute('data-equipment-x'),
    y: node.getAttribute('data-equipment-y'),
  }))).toEqual(otherBefore)
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(250)
  expect((await state(page)).x).toBeCloseTo(before.x, 5)
  await page.keyboard.press('Control+y')
  await page.waitForTimeout(250)
  expect((await state(page)).x).toBeCloseTo(moved.x, 5)

  await page.locator('[data-equipment-handle="rotate"]').click()
  await page.waitForTimeout(250)
  const rotated = await state(page)
  expect(rotated.angle).toBe(15)
  const scaleHandle = page.locator('[data-equipment-handle="scale"]')
  const scaleBox = (await scaleHandle.boundingBox())!
  await page.mouse.move(scaleBox.x + scaleBox.width / 2, scaleBox.y + scaleBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(scaleBox.x + scaleBox.width / 2 + 35, scaleBox.y + scaleBox.height / 2 + 35, { steps: 6 })
  await page.mouse.up()
  await page.waitForTimeout(250)
  const transformed = await state(page)
  expect(transformed.angle).toBe(15)
  expect(transformed.scale).toBeGreaterThan(1.25)
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(300)
  expect((await state(page)).scale).toBeCloseTo(1.25, 5)
  expect((await state(page)).angle).toBe(0)
  await page.keyboard.press('Control+y')
  await page.keyboard.press('Control+y')
  await page.waitForTimeout(300)

  await page.screenshot({ path: info.outputPath('equipment-two.png') })
  const selectedSvgFile = info.outputPath('selected-equipment.svg')
  await exportSvg(page, app, selectedSvgFile)
  const selectedSvgText = await readFile(selectedSvgFile, 'utf8')
  expect(selectedSvgText).toContain('data-equipment-kind="round-bottom-flask"')
  expect(selectedSvgText).not.toContain('data-equipment-kind="distillation-head"')
  await page.mouse.click(canvas.x + 40, canvas.y + 40)
  await page.waitForTimeout(200)
  const svgFile = info.outputPath('mixed-equipment.svg')
  await exportSvg(page, app, svgFile)
  const svgText = await readFile(svgFile, 'utf8')
  expect(svgText).toContain('data-equipment-kind="round-bottom-flask"')
  expect(svgText).toContain('data-equipment-kind="distillation-head"')
  const file = info.outputPath('equipment.mold')
  await saveMold(page, app, file)
  const graphics = await readGraphics(file)
  const files = unzipSync(new Uint8Array(await readFile(file)))
  const previewText = strFromU8(files['previews/preview.svg'])
  expect(previewText).toContain('data-equipment-kind="round-bottom-flask"')
  expect(previewText).toContain('data-equipment-kind="distillation-head"')
  expect((previewText.match(/<ellipse/g) ?? []).length).toBeGreaterThanOrEqual(6)
  expect(graphics?.equipment).toHaveLength(2)
  expect(graphics!.equipment![0].kind).toBe('round-bottom-flask')
  expect(graphics!.equipment![1].kind).toBe('distillation-head')
  const ids = graphics!.equipment!.map((item) => item.id)
  expect(new Set(ids).size).toBe(2)
  await openFile(page, app, file)
  await page.waitForTimeout(400)
  expect((await state(page)).count).toBe(2)
  expect(await page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(6)
  const reopened = await readGraphics(file)
  expect(reopened?.equipment?.map((item) => item.id)).toEqual(ids)
})

test('T08.1: all twelve equipment kinds can be placed and reopened', async ({}, info) => {
  test.setTimeout(180_000)
  test.skip(isBrowser(), '桌面原生保存/重开路径')
  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  const canvas = (await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').boundingBox())!
  let index = 0
  for (const kind of ALL_KINDS) {
    await dropEquipment(page, kind, canvas.x + 365 + (index % 4) * 140, canvas.y + 260 + Math.floor(index / 4) * 150)
    index += 1
  }
  expect((await state(page)).count).toBe(12)
  const kinds = await page.locator('[data-equipment-id]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-equipment-kind')))
  expect(new Set(kinds)).toEqual(new Set(ALL_KINDS))
  await page.locator('.left-tool-panel').getByTestId('mold-select-rectangle').click()
  for (let index = 0; index < ALL_KINDS.length; index += 1) {
    const item = page.locator('[data-equipment-id]').nth(index)
    const box = (await item.boundingBox())!
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await page.keyboard.press(']')
    await page.keyboard.press('+')
    const movedBox = (await item.boundingBox())!
    await page.mouse.move(movedBox.x + movedBox.width / 2, movedBox.y + movedBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(movedBox.x + movedBox.width / 2 + 8, movedBox.y + movedBox.height / 2 + 6, { steps: 4 })
    await page.mouse.up()
  }
  await page.waitForTimeout(300)
  for (const item of await page.locator('[data-equipment-id]').all()) {
    expect(await item.getAttribute('data-equipment-angle')).toBe('15')
    expect(Number(await item.getAttribute('data-equipment-scale'))).toBeGreaterThan(1.25)
  }
  await page.screenshot({ path: info.outputPath('all-equipment.png') })
  const file = info.outputPath('all-equipment.mold')
  await saveMold(page, app, file)
  const graphics = await readGraphics(file)
  expect(graphics?.equipment).toHaveLength(12)
  await openFile(page, app, file)
  await page.waitForTimeout(400)
  expect((await state(page)).count).toBe(12)
  expect(await page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(3)
})

test('T08.1: equipment keeps brackets and a TLC plate on the same sheet', async ({}, info) => {
  test.setTimeout(180_000)
  test.skip(isBrowser(), '桌面原生保存/重开路径')
  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  const canvas = (await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').boundingBox())!
  await page.locator('.left-tool-panel').getByTestId('mold-bracket-square').click()
  await page.mouse.move(canvas.x + 250, canvas.y + 180)
  await page.mouse.down()
  await page.mouse.move(canvas.x + 340, canvas.y + 280, { steps: 5 })
  await page.mouse.up()
  await expect(page.locator('[data-bracket-id]')).toHaveCount(1)
  await page.locator('.left-tool-panel').getByTestId('mold-template-exp').click({ delay: 550 })
  await page.getByTestId('experimental-category-tlc').click()
  const plateTile = page.getByTestId('experimental-tlc-plate')
  const plateBox = (await plateTile.boundingBox())!
  await page.mouse.move(plateBox.x + plateBox.width / 2, plateBox.y + plateBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(canvas.x + 700, canvas.y + 400, { steps: 8 })
  await page.mouse.up()
  await page.waitForTimeout(350)
  await dropEquipment(page, 'round-bottom-flask', canvas.x + 400, canvas.y + 350)
  const plateBefore = await page.locator('[data-plate-id]').first().getAttribute('data-plate-x')
  const bracketBefore = await page.locator('[data-bracket-id] .bracket-path').first().getAttribute('transform')
  const equipmentBefore = await page.locator('[data-equipment-id]').first().getAttribute('data-equipment-x')
  await page.locator('.left-tool-panel').getByTestId('mold-select-rectangle').click()
  const equipmentBox = (await page.locator('[data-equipment-id]').first().boundingBox())!
  await page.mouse.click(equipmentBox.x + equipmentBox.width / 2, equipmentBox.y + equipmentBox.height / 2)
  await page.mouse.move(equipmentBox.x + equipmentBox.width / 2, equipmentBox.y + equipmentBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(equipmentBox.x + equipmentBox.width / 2 + 24, equipmentBox.y + equipmentBox.height / 2 + 10, { steps: 5 })
  await page.mouse.up()
  await page.waitForTimeout(250)
  expect(await page.locator('[data-equipment-id]').first().getAttribute('data-equipment-x')).not.toBe(equipmentBefore)
  expect(await page.locator('[data-plate-id]').first().getAttribute('data-plate-x')).toBe(plateBefore)
  expect(await page.locator('[data-bracket-id] .bracket-path').first().getAttribute('transform')).toBe(bracketBefore)
  expect(await page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(6)
  const file = info.outputPath('mixed-plate-equipment.mold')
  await saveMold(page, app, file)
  const graphics = await readGraphics(file)
  expect(graphics?.equipment).toHaveLength(1)
  expect(graphics?.plates).toHaveLength(1)
  await openFile(page, app, file)
  await page.waitForTimeout(400)
  expect(await page.locator('[data-plate-id]').count()).toBe(1)
  expect(await page.locator('[data-equipment-id]').count()).toBe(1)
  expect(await page.locator('[data-bracket-id]').count()).toBe(1)
})

test('T08.1: equipment placement and transforms work on desktop and production Web', async () => {
  test.setTimeout(120_000)
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  const canvas = (await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').boundingBox())!
  await dropEquipment(page, 'round-bottom-flask', canvas.x + 420, canvas.y + 340)
  await dropEquipment(page, 'distillation-head', canvas.x + 560, canvas.y + 340)
  expect((await state(page)).count).toBe(2)
  await page.locator('.left-tool-panel').getByTestId('mold-select-rectangle').click()
  const item = page.locator('[data-equipment-id]').first()
  const box = (await item.boundingBox())!
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await page.keyboard.press(']')
  await page.keyboard.press('+')
  await page.waitForTimeout(200)
  expect(Number(await item.getAttribute('data-equipment-angle'))).toBe(15)
  expect(Number(await item.getAttribute('data-equipment-scale'))).toBeGreaterThan(1.25)
  await page.keyboard.press('[')
  await page.keyboard.press('-')
  expect(Number(await item.getAttribute('data-equipment-angle'))).toBe(0)
  expect(Number(await item.getAttribute('data-equipment-scale'))).toBeCloseTo(1.25 * 0.99, 5)
  expect(await page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(3)
})

test('T08.1: Escape cancels a menu drag without an object or history entry', async () => {
  test.skip(isBrowser(), '键盘取消路径在桌面入口验收')
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  const canvas = (await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').boundingBox())!
  await openEquipment(page)
  const tile = page.getByTestId('experimental-equipment-round-bottom-flask')
  const tileBox = (await tile.boundingBox())!
  await page.mouse.move(tileBox.x + tileBox.width / 2, tileBox.y + tileBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(canvas.x + 420, canvas.y + 340, { steps: 6 })
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await page.waitForTimeout(300)
  expect(await page.locator('[data-equipment-id]').count()).toBe(0)
  expect(await page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(3)
})

test('T08.1: switching tabs during an equipment drag cancels A and never writes B', async ({}, info) => {
  test.setTimeout(120_000)
  test.skip(isBrowser(), 'Ctrl+Tab 桌面切换路径')
  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  const savedA = info.outputPath('equipment-switch-A.mold')
  await saveMold(page, app, savedA)
  await page.getByTestId('new-document-tab').click()
  // 新标签要等上一份图稿的草稿写完才建好，固定等 400 毫秒不够。
  await waitForTabEditor(page, page.getByRole('tab').nth(1))
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  const savedB = info.outputPath('equipment-switch-B.mold')
  await saveMold(page, app, savedB)
  const tabs = page.getByRole('tab')
  await tabs.first().locator('.document-tab-name').click()
  await page.waitForTimeout(400)
  const canvas = (await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').boundingBox())!
  await beginEquipmentDrag(page, 'round-bottom-flask', canvas.x + 520, canvas.y + 350)
  await page.keyboard.press('Control+Tab')
  await page.waitForTimeout(500)
  expect(await page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(3)
  await page.mouse.up()
  await page.waitForTimeout(400)
  expect(await page.locator('[data-equipment-id]').count()).toBe(0)
  expect((await page.title()).startsWith('*')).toBe(false)
  await tabs.first().locator('.document-tab-name').click()
  await page.waitForTimeout(400)
  expect(await page.locator('[data-equipment-id]').count()).toBe(0)
  expect((await readGraphics(savedA))?.equipment ?? []).toHaveLength(0)
  expect((await readGraphics(savedB))?.equipment ?? []).toHaveLength(0)
})

test('click places once, touch selection exports and deletes whole equipment in one step', async ({}, info) => {
  test.setTimeout(150_000)
  const { page, app } = await launchApp()
  const canvas = (await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').boundingBox())!
  const items = page.locator('[data-equipment-id]')
  const selected = page.locator('[data-equipment-selected="true"]')
  const arm = async (kind: string) => {
    await openEquipment(page)
    await page.getByTestId('experimental-equipment-' + kind).click()
    await expect(page.getByTestId('equipment-preview')).toBeVisible()
  }
  await arm('volumetric-flask')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('equipment-preview')).toHaveCount(0)
  await expect(items).toHaveCount(0)
  const kinds = ['volumetric-flask', 'retort-stand', 'watch-glass']
  const y = canvas.y + 310
  const x = canvas.x + 340
  for (const [i, kind] of kinds.entries()) {
    await arm(kind)
    await page.mouse.move(x + i * 165, y)
    const preview = (await page.getByTestId('equipment-preview').boundingBox())!
    await page.mouse.click(x + i * 165, y)
    await expect(page.getByTestId('equipment-preview')).toHaveCount(0)
    await expect(items).toHaveCount(i + 1)
    const node = items.nth(i)
    await expect(node).toHaveAttribute('data-equipment-scale', '1.25')
    const box = (await node.locator('.equipment-body').boundingBox())!
    expect(box.x + box.width / 2).toBeCloseTo(x + i * 165, 0)
    expect(box.width).toBeCloseTo(preview.width, 0)
    await page.mouse.click(canvas.x + 70, y)
    await expect(items).toHaveCount(i + 1)
  }
  const rectangle = page.locator('.left-tool-panel').getByTestId('mold-select-rectangle')
  await expect(rectangle).toHaveClass(/tool-active/)
  const ids = await items.evaluateAll(nodes => nodes.map(n => n.getAttribute('data-equipment-id')))
  await page.mouse.click(x, y)
  await expect(items.first()).toHaveAttribute('data-equipment-selected', 'true')
  await page.keyboard.press(']')
  await expect(items.first()).toHaveAttribute('data-equipment-angle', '15')
  await page.mouse.move(x - 70, y - 100)
  await page.mouse.down()
  await page.mouse.move(x + 150, y - 4, { steps: 10 })
  await page.mouse.up()
  await expect(selected).toHaveCount(2)
  await expect(selected.nth(1)).toHaveAttribute('data-equipment-kind', 'retort-stand')
  await page.screenshot({ path: info.outputPath('touch-select.png') })
  const svg = await exportSvg(page, app, info.outputPath('two.svg'))
  expect(svg).toContain('volumetric-flask')
  expect(svg).toContain('retort-stand')
  expect(svg).not.toContain('watch-glass')
  await page.keyboard.press('Delete')
  await expect(items).toHaveCount(1)
  await expect(items).toHaveAttribute('data-equipment-kind', 'watch-glass')
  await page.keyboard.press('Control+z')
  await expect(items).toHaveCount(3)
  expect(await items.evaluateAll(nodes => nodes.map(n => n.getAttribute('data-equipment-id')))).toEqual(ids)
  await page.keyboard.press('Control+y')
  await expect(items).toHaveCount(1)
  await page.keyboard.press('Control+z')
  await expect(items).toHaveCount(3)
  const file = info.outputPath('new-equipment.mold')
  await saveMold(page, app, file)
  await closeTab(page)
  await openFile(page, app, file)
  await expect(items).toHaveCount(3)
  expect(await items.evaluateAll(nodes => nodes.map(n => n.getAttribute('data-equipment-id')))).toEqual(ids)
})
