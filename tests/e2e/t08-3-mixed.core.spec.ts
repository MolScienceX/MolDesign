import { copyFile, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { strFromU8, unzipSync } from 'fflate'
import { clearInitialPlateSpots, closeApps, isBrowser, launchApp } from './helpers'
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

const equipments = (page: Page) => page.evaluate(() => [...document.querySelectorAll<SVGGElement>('[data-equipment-id]')].map((node) => ({
  id: node.getAttribute('data-equipment-id'),
  kind: node.getAttribute('data-equipment-kind'),
  x: Number(node.getAttribute('data-equipment-x')),
  y: Number(node.getAttribute('data-equipment-y')),
  scale: Number(node.getAttribute('data-equipment-scale')),
  angle: Number(node.getAttribute('data-equipment-angle')),
})))

const joint = (page: Page, equipmentId: string, jointId: string) => page.locator(`[data-joint-equipment="${equipmentId}"][data-joint-sensor="${jointId}"]`)
const jointWorld = async (page: Page, equipmentId: string, jointId: string) => {
  const value = await joint(page, equipmentId, jointId).getAttribute('data-joint-world')
  const [x, y] = value!.split(' ').map(Number)
  return { x, y }
}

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

const dropTlc = async (page: Page, x: number, y: number) => {
  await page.locator('.left-tool-panel').getByTestId('mold-template-exp').click({ delay: 550 })
  await page.getByTestId('experimental-category-tlc').click()
  const tile = page.getByTestId('experimental-tlc-plate')
  const tb = (await tile.boundingBox())!
  await page.mouse.move(tb.x + tb.width / 2, tb.y + tb.height / 2)
  await page.mouse.down()
  await page.mouse.move(x, y, { steps: 8 })
  await page.mouse.wheel(0, 100)
  await expect(page.getByTestId('tlc-aspect-preview')).toHaveAttribute('data-columns', '2')
  await page.mouse.up()
  await page.waitForTimeout(350)
}

async function dropEquipment(page: Page, kind: string, x: number, y: number) {
  await page.locator('.left-tool-panel').getByTestId('mold-template-exp').click({ delay: 550 })
  await page.getByTestId('experimental-category-equipment').click()
  const tile = page.getByTestId(`experimental-equipment-${kind}`)
  const tb = (await tile.boundingBox())!
  await page.mouse.move(tb.x + tb.width / 2, tb.y + tb.height / 2)
  await page.mouse.down()
  await page.mouse.move(x, y, { steps: 8 })
  await page.mouse.up()
  await page.waitForTimeout(350)
}

const readMold = async (file: string) => {
  const files = unzipSync(new Uint8Array(await readFile(file)))
  return {
    graphics: files['graphics.json'] ? JSON.parse(strFromU8(files['graphics.json'])) : null,
    ket: files['content.ket'] ? JSON.parse(strFromU8(files['content.ket'])) : null,
    preview: files['previews/preview.svg'] ? strFromU8(files['previews/preview.svg']) : '',
    files,
  }
}

const activeStats = (page: Page) => page.evaluate(() => ({
  atoms: window.ketcher!.editor.struct().atoms.size,
  bonds: window.ketcher!.editor.struct().bonds.size,
  selection: window.ketcher!.editor.selection(),
  title: document.title,
}))

async function sampleFile(info: { outputPath: (name: string) => string }, name: string) {
  return info.outputPath(name)
}

async function selectBenzene(page: Page) {
  await page.locator('.left-tool-panel').getByTestId('mold-select-rectangle').click()
  await page.evaluate(() => window.ketcher!.editor.selection(null))
  const boxes = await page.locator('[data-ketcher-editor]:visible [data-atom-id]').evaluateAll((nodes) => nodes.map((node) => {
    const rect = (node as SVGElement).getBoundingClientRect()
    return { x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom }
  }))
  const minX = Math.min(...boxes.map((box) => box.x)) - 18
  const minY = Math.min(...boxes.map((box) => box.y)) - 18
  const maxX = Math.max(...boxes.map((box) => box.right)) + 18
  const maxY = Math.max(...boxes.map((box) => box.bottom)) + 18
  await page.mouse.move(minX, minY)
  await page.mouse.down()
  await page.mouse.move(maxX, maxY, { steps: 8 })
  await page.mouse.up()
  await page.waitForTimeout(300)
}

async function readProperties(page: Page, resultPage: Page) {
  const result = resultPage.locator('.chemical-properties-result')
  await expect(result).toBeVisible({ timeout: 30_000 })
  await expect(result.locator('.chemical-properties-result__basic tbody tr')).toHaveCount(4)
  return result.evaluate((element) => ({
    basic: [...element.querySelectorAll('.chemical-properties-result__basic td')].map((cell) => cell.textContent),
    peaks: [...element.querySelectorAll('.chemical-properties-result__peaks tbody tr')].map((row) => [...row.querySelectorAll('td')].map((cell) => cell.title)),
    sticks: [...element.querySelectorAll('.chemical-properties-result__stick')].map((line) => line.textContent),
    axis: [...element.querySelectorAll('.chemical-properties-result__axis-label')].map((node) => node.textContent),
  }))
}

async function closeProperties(app: ElectronApplication | undefined, resultPage: Page, mainPage: Page) {
  if (app) {
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows().find((window) => window.getTitle() === '基本属性')?.close()
    })
    await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((window) => window.getTitle() === '基本属性').length)).toBe(0)
  } else {
    await resultPage.keyboard.press('Escape')
    await expect(resultPage.locator('.chemical-properties-result')).toBeHidden({ timeout: 10_000 })
  }
  await expect(mainPage.getByTestId('editor-status')).toContainText(/已就绪|ready/, { timeout: 30_000 })
}

async function exportPng(page: Page, app: ElectronApplication | undefined, file: string): Promise<Buffer> {
  if (app) {
    await app.evaluate(({ dialog }, target) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: target })
    }, file)
  }
  const run = async () => {
    await page.getByRole('button', { name: '≡ 菜单' }).click()
    await page.locator('.menu-primary').getByRole('button', { name: '文件 ▸', exact: true }).click()
    await page.locator('.full-menu-popup').getByRole('button', { name: /^导出 ▸$/ }).click()
    await page.locator('.full-menu-popup').getByRole('button', { name: '导出图片 PNG', exact: true }).click()
  }
  if (app) await run()
  else {
    const downloading = page.waitForEvent('download', { timeout: 15_000 })
    await run()
    const dialog = page.getByRole('dialog', { name: '保存文件' })
    await dialog.locator('input[name="filename"]').fill(path.basename(file))
    await dialog.getByRole('button', { name: '下载', exact: true }).click()
    await (await downloading).saveAs(file)
  }
  await expect.poll(() => readFile(file).then((bytes) => bytes.length > 0, () => false)).toBe(true)
  return readFile(file)
}

test('T08.3: benzene + two-column TLC + snapped equipment round-trip and exports', async ({}, info) => {
  test.setTimeout(360_000)
  const { page, app } = await launchApp({ nativePropertiesWindow: !isBrowser() })
  const canvas = (await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').boundingBox())!
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  await page.waitForTimeout(300)
  await page.getByTestId('new-document-tab').click()
  await page.waitForTimeout(400)
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  const bFile = await sampleFile(info, 'B-乙醇.mold')
  await saveMold(page, app, bFile, /^另存为/)
  const tabs = page.getByRole('tab')
  await tabs.first().locator('.document-tab-name').click()
  await page.waitForTimeout(400)

  await dropTlc(page, canvas.x + 240, canvas.y + 310)
  await clearInitialPlateSpots(page)
  await addSpotAt(page, 0.25, 0.50)
  await addSpotAt(page, 0.25, 0.25)
  await addSpotAt(page, 0.75, 0.70)
  const initialSpots = await spots(page)
  expect(initialSpots.map((spot) => spot.lane)).toEqual([0, 0, 1])
  expect(initialSpots[0].rf).toBeCloseTo(0.5, 1)
  expect(initialSpots[1].rf).toBeCloseTo(0.25, 1)
  expect(initialSpots[2].rf).toBeCloseTo(0.7, 1)

  await dropEquipment(page, 'round-bottom-flask', canvas.x + 850, canvas.y + 350)
  await dropEquipment(page, 'distillation-head', canvas.x + 1010, canvas.y + 350)
  await page.locator('.left-tool-panel').getByTestId('mold-select-rectangle').click()
  let allEquipment = await equipments(page)
  const flask = allEquipment.find((item) => item.kind === 'round-bottom-flask')!
  const head = allEquipment.find((item) => item.kind === 'distillation-head')!
  await page.locator(`[data-equipment-kind="round-bottom-flask"] .equipment-body`).click()
  await page.keyboard.press(']')
  await page.waitForTimeout(200)
  const flaskAfterRotate = (await equipments(page)).find((item) => item.id === flask.id!)!
  expect(flaskAfterRotate.angle).toBe(15)

  const fb = (await joint(page, flask.id!, 'joint-24-40-neck').boundingBox())!
  const hb = (await joint(page, head.id!, 'joint-24-40-bottom').boundingBox())!
  const headBody = (await page.locator(`[data-equipment-id="${head.id}"] .equipment-body`).boundingBox())!
  const start = { x: headBody.x + headBody.width / 2, y: headBody.y + headBody.height / 2 }
  const target = { x: start.x + (fb.x + fb.width / 2) - (hb.x + hb.width / 2) + 4, y: start.y + (fb.y + fb.height / 2) - (hb.y + hb.height / 2) }
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(target.x, target.y, { steps: 10 })
  await expect(page.locator(`[data-equipment-id="${head.id}"]`)).toHaveAttribute('data-equipment-snap-target', flask.id!)
  await page.mouse.up()
  await page.waitForTimeout(300)
  const snappedFlask = await jointWorld(page, flask.id!, 'joint-24-40-neck')
  const snappedHead = await jointWorld(page, head.id!, 'joint-24-40-bottom')
  expect(snappedHead.x).toBeCloseTo(snappedFlask.x, 3)
  expect(snappedHead.y).toBeCloseTo(snappedFlask.y, 3)
  await page.screenshot({ path: info.outputPath('A-起点.png') })

  await page.mouse.click(canvas.x + 40, canvas.y + 40)
  const startFile = await sampleFile(info, '联验-起点.mold')
  await saveMold(page, app, startFile, /^另存为/)
  const startData = await readMold(startFile)
  expect(startData.graphics.plates).toHaveLength(1)
  expect(startData.graphics.plates[0].columns).toBe(2)
  expect(startData.graphics.equipment).toHaveLength(2)
  await page.locator('.document-tab.active .document-tab-close').click()
  await page.waitForTimeout(350)
  await openFile(page, app, startFile)
  await page.waitForTimeout(400)
  await page.locator('.left-tool-panel').getByTestId('mold-select-rectangle').click()
  const cleanTitle = await page.title()
  expect(cleanTitle.startsWith('*')).toBe(false)
  expect((await plateState(page)).columns).toBe(2)
  expect((await spots(page)).map((spot) => spot.id)).toEqual(initialSpots.map((spot) => spot.id))
  expect(await page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(6)
  expect(await page.evaluate(() => window.ketcher!.editor.struct().bonds.size)).toBe(6)
  await writeFile(info.outputPath('start-reading.json'), JSON.stringify({
    startFile,
    plates: startData.graphics.plates,
    equipment: startData.graphics.equipment,
    spots: initialSpots,
    atoms: await page.evaluate(() => window.ketcher!.editor.struct().atoms.size),
    bonds: await page.evaluate(() => window.ketcher!.editor.struct().bonds.size),
    snappedFlask,
    snappedHead,
  }, null, 2))

  // Reopen: rotate head 15, drag A1 to ~0.65.
  allEquipment = await equipments(page)
  const reopenedFlask = allEquipment.find((item) => item.kind === 'round-bottom-flask')!
  const reopenedHead = allEquipment.find((item) => item.kind === 'distillation-head')!
  const flaskBefore = await equipments(page)
  const headBefore = (await equipments(page)).find((item) => item.id === reopenedHead.id!)!
  await page.locator(`[data-equipment-kind="distillation-head"] .equipment-body`).click()
  await page.keyboard.press(']')
  await page.waitForTimeout(250)
  const headRotated = (await equipments(page)).find((item) => item.id === reopenedHead.id!)!
  expect(headRotated.angle).toBe((headBefore.angle + 15) % 360)
  expect((await equipments(page)).find((item) => item.id === reopenedFlask.id!)).toEqual(flaskBefore.find((item) => item.id === reopenedFlask.id!))
  const spotsBeforeDrag = await spots(page)
  const plateBox = (await page.locator('[data-plate-id] rect.tlc-plate').boundingBox())!
  const a1Box = (await page.locator('[data-spot-id]').first().locator('circle.tlc-spot-hit').boundingBox())!
  const targetY = plateBox.y + plateBox.height * (0.78 - 0.65 * 0.70)
  await dragSpot(page, 0, targetY - (a1Box.y + a1Box.height / 2))
  const spotsAfterDrag = await spots(page)
  expect(spotsAfterDrag[0].rf).toBeGreaterThan(0.62)
  expect(spotsAfterDrag[0].rf).toBeLessThan(0.68)
  expect(spotsAfterDrag[1]).toEqual(spotsBeforeDrag[1])
  expect(spotsAfterDrag[2]).toEqual(spotsBeforeDrag[2])

  await selectBenzene(page)
  const selectedStats = await activeStats(page)
  expect(selectedStats.atoms).toBe(6)
  expect(selectedStats.bonds).toBe(6)
  const beforeProperties = await activeStats(page)
  let propertiesPage = page
  if (app) {
    const next = app.waitForEvent('window', { timeout: 30_000 })
    await page.getByRole('button', { name: '基本属性', exact: true }).click()
    propertiesPage = await next
  } else {
    await page.getByRole('button', { name: '基本属性', exact: true }).click()
  }
  const properties = await readProperties(page, propertiesPage)
  await writeFile(info.outputPath('properties.json'), JSON.stringify(properties, null, 2))
  expect(properties.basic.join(' ').replace(/\s/g, '')).toContain('C6H6')
  expect(Number.parseFloat(properties.peaks[0][0])).toBeCloseTo(78.046950, 5)
  expect(properties.axis.join(' ')).toContain('g/mol')
  await propertiesPage.screenshot({ path: info.outputPath('properties.png') })
  await closeProperties(app, propertiesPage, page)
  const afterProperties = await activeStats(page)
  expect(afterProperties.selection).toEqual(beforeProperties.selection)

  await page.keyboard.press('Control+z')
  await page.waitForTimeout(300)
  expect((await spots(page))[0].rf).toBeCloseTo(spotsBeforeDrag[0].rf, 3)
  expect((await equipments(page)).find((item) => item.id === reopenedHead.id!)!.angle).toBe(headRotated.angle)
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(300)
  expect((await equipments(page)).find((item) => item.id === reopenedHead.id!)!.angle).toBe(headBefore.angle)
  expect(await page.title()).toBe(cleanTitle)
  await page.keyboard.press('Control+y')
  await page.keyboard.press('Control+y')
  await page.waitForTimeout(300)
  expect((await spots(page))[0].rf).toBeCloseTo(spotsAfterDrag[0].rf, 3)
  expect((await page.title()).startsWith('*')).toBe(true)

  // Independent move and snap, then one-step undo/redo.
  const headNow = (await equipments(page)).find((item) => item.id === reopenedHead.id!)!
  const bodyBox = (await page.locator(`[data-equipment-id="${headNow.id}"] .equipment-body`).boundingBox())!
  await page.mouse.move(bodyBox.x + bodyBox.width / 2, bodyBox.y + bodyBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(bodyBox.x + bodyBox.width / 2 + 190, bodyBox.y + bodyBox.height / 2 + 110, { steps: 8 })
  await page.mouse.up()
  await page.waitForTimeout(250)
  const awayHead = (await equipments(page)).find((item) => item.id === reopenedHead.id!)!
  const fb2 = (await joint(page, reopenedFlask.id!, 'joint-24-40-neck').boundingBox())!
  const hb2 = (await joint(page, reopenedHead.id!, 'joint-24-40-bottom').boundingBox())!
  const body2 = (await page.locator(`[data-equipment-id="${reopenedHead.id}"] .equipment-body`).boundingBox())!
  const start2 = { x: body2.x + body2.width / 2, y: body2.y + body2.height / 2 }
  await page.mouse.move(start2.x, start2.y)
  await page.mouse.down()
  await page.mouse.move(start2.x + (fb2.x + fb2.width / 2) - (hb2.x + hb2.width / 2) + 4, start2.y + (fb2.y + fb2.height / 2) - (hb2.y + hb2.height / 2), { steps: 10 })
  await page.mouse.up()
  await page.waitForTimeout(300)
  const snappedAgain = (await equipments(page)).find((item) => item.id === reopenedHead.id!)!
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(250)
  expect((await equipments(page)).find((item) => item.id === reopenedHead.id!)).toEqual(awayHead)
  await page.keyboard.press('Control+y')
  await page.waitForTimeout(250)
  expect((await equipments(page)).find((item) => item.id === reopenedHead.id!)).toEqual(snappedAgain)

  // Save edited, close/reopen, switch B and back.
  const editedFile = await sampleFile(info, '联验-编辑后.mold')
  await page.mouse.click(canvas.x + 40, canvas.y + 40)
  await saveMold(page, app, editedFile, /^另存为/)
  const editedData = await readMold(editedFile)
  await page.locator('.document-tab.active .document-tab-close').click()
  await page.waitForTimeout(300)
  await openFile(page, app, editedFile)
  await page.waitForTimeout(400)
  await page.locator('.left-tool-panel').getByTestId('mold-select-rectangle').click()
  await page.getByRole('tab').filter({ hasText: /^B-乙醇\.mold/ }).locator('.document-tab-name').click()
  await page.waitForTimeout(350)
  expect(await page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(3)
  expect(await page.evaluate(() => window.ketcher!.editor.struct().bonds.size)).toBe(2)
  expect(await page.locator('[data-plate-id]').count()).toBe(0)
  expect(await page.locator('[data-equipment-id]').count()).toBe(0)
  await page.screenshot({ path: info.outputPath('B-乙醇.png') })
  await page.getByRole('tab').filter({ hasText: /^联验-编辑后\.mold/ }).locator('.document-tab-name').click()
  await page.waitForTimeout(350)
  await page.screenshot({ path: info.outputPath('A-编辑后.png') })

  // Exports: molecule only, equipment only, plate only, full.
  await page.evaluate(() => window.ketcher!.editor.selection('all'))
  const moleculeSvg = await exportSvg(page, app, info.outputPath('selected-molecule.svg'))
  expect(moleculeSvg).not.toContain('data-equipment-kind')
  expect(new Set([...moleculeSvg.matchAll(/data-bondid="([^"]+)"/g)].map((match) => match[1])).size).toBe(6)
  await page.locator(`[data-equipment-kind="round-bottom-flask"] .equipment-body`).click()
  const equipmentSvg = await exportSvg(page, app, info.outputPath('selected-equipment.svg'))
  expect(equipmentSvg).toContain('data-equipment-kind="round-bottom-flask"')
  expect(equipmentSvg).not.toContain('tlc-plate')
  await page.locator('[data-plate-id] rect.tlc-plate').click()
  const plateSvg = await exportSvg(page, app, info.outputPath('selected-plate.svg'))
  expect(plateSvg).toContain('tlc-plate')
  expect(plateSvg).not.toContain('data-equipment-kind')
  await page.mouse.click(canvas.x + 40, canvas.y + 40)
  const fullSvg = await exportSvg(page, app, info.outputPath('mixed-full.svg'))
  expect(fullSvg).toContain('tlc-plate')
  expect(fullSvg).toContain('data-equipment-kind="round-bottom-flask"')
  expect(fullSvg).toContain('data-equipment-kind="distillation-head"')
  expect((fullSvg.match(/class="tlc-spot"/g) ?? []).length).toBe(3)
  expect(new Set([...fullSvg.matchAll(/data-bondid="([^"]+)"/g)].map((match) => match[1])).size).toBe(6)
  expect(fullSvg).not.toContain('equipment-selection')
  expect(fullSvg).not.toContain('data-equipment-handle')
  expect(fullSvg).not.toContain('tlc-drag-ghost')
  expect(fullSvg).toContain('tlc-plate-label')
  expect(fullSvg).toContain('TLC · 2')
  expect(fullSvg).toContain('tlc-lane-label')
  const spotRadius = Number(fullSvg.match(/class="tlc-spot"[^>]* r="([\d.]+)"/)?.[1])
  const spotFont = Number(fullSvg.match(/class="tlc-spot-rf"[^>]* font-size="([\d.]+)"/)?.[1])
  const plateWidth = Number(fullSvg.match(/class="tlc-plate"[^>]* width="([\d.]+)"/)?.[1])
  expect(spotRadius).toBeGreaterThanOrEqual(3)
  expect(spotFont).toBeGreaterThanOrEqual(8)
  expect(plateWidth / spotRadius).toBeLessThan(30)
  expect(editedData.preview).toContain('class="tlc-plate-label"')
  expect(editedData.preview).toMatch(/class="tlc-spot"[^>]* r="3\.5"/)
  const fullPng = await exportPng(page, app, info.outputPath('mixed-full.png'))
  expect(fullPng.length).toBeGreaterThan(1000)
  await writeFile(info.outputPath('mixed-reading.json'), JSON.stringify({
    start: { plates: startData.graphics.plates, equipment: startData.graphics.equipment, spots: initialSpots, flask: snappedFlask, head: snappedHead },
    edited: { plates: editedData.graphics.plates, equipment: editedData.graphics.equipment, spots: spotsAfterDrag, headAfterRotate: headRotated, headSnappedAgain: snappedAgain },
    properties,
    exports: { molecule: moleculeSvg.length, equipment: equipmentSvg.length, plate: plateSvg.length, full: fullSvg.length },
  }, null, 2))
})

test('T08.3: side joint near flask neck remains free and saves an incompatible sample', async ({}, info) => {
  test.setTimeout(150_000)
  test.skip(isBrowser(), '桌面样本交付')
  const { page, app } = await launchApp()
  const file = info.outputPath('不兼容-侧口靠近瓶口.mold')
  await copyFile('tests/fixtures/equipment/equipment.mold', file)
  await openFile(page, app, file)
  await page.waitForTimeout(400)
  await page.locator('.left-tool-panel').getByTestId('mold-select-rectangle').click()
  const nodes = await page.locator('[data-equipment-id]').evaluateAll((items) => Object.fromEntries(items.map((node) => [node.getAttribute('data-equipment-kind'), node.getAttribute('data-equipment-id')])))
  const flask = nodes['round-bottom-flask']
  const head = nodes['distillation-head']
  const body = (await page.locator(`[data-equipment-id="${head}"] .equipment-body`).boundingBox())!
  await page.mouse.move(body.x + body.width / 2, body.y + body.height / 2)
  await page.mouse.down()
  await page.mouse.move(body.x + body.width / 2 + 190, body.y + body.height / 2 + 110, { steps: 8 })
  await page.mouse.up()
  await page.waitForTimeout(250)
  await page.locator(`[data-equipment-id="${flask}"] .equipment-body`).click()
  await page.keyboard.press('[')
  await page.locator(`[data-equipment-id="${head}"] .equipment-body`).click()
  for (let index = 0; index < 6; index += 1) await page.keyboard.press(']')
  await page.waitForTimeout(250)
  const source = (await joint(page, head, 'joint-24-40-side').boundingBox())!
  const target = (await joint(page, flask, 'joint-24-40-neck').boundingBox())!
  const headBody = (await page.locator(`[data-equipment-id="${head}"] .equipment-body`).boundingBox())!
  const start = { x: headBody.x + headBody.width / 2, y: headBody.y + headBody.height / 2 }
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(start.x + (target.x + target.width / 2) - (source.x + source.width / 2) + 3, start.y + (target.y + target.height / 2) - (source.y + source.height / 2), { steps: 10 })
  await expect(page.locator(`[data-equipment-id="${head}"]`)).not.toHaveAttribute('data-equipment-snap-target', flask)
  await page.screenshot({ path: info.outputPath('不兼容-侧口靠近瓶口.png') })
  await page.mouse.move(start.x + (target.x + target.width / 2) - (source.x + source.width / 2) + 60, start.y + (target.y + target.height / 2) - (source.y + source.height / 2) + 35, { steps: 5 })
  await page.mouse.up()
  await page.waitForTimeout(250)
  const sideWorld = await jointWorld(page, head, 'joint-24-40-side')
  const neckWorld = await jointWorld(page, flask, 'joint-24-40-neck')
  expect(Math.hypot(sideWorld.x - neckWorld.x, sideWorld.y - neckWorld.y)).toBeGreaterThan(1.5)
  await saveMold(page, app, info.outputPath('不兼容-侧口靠近瓶口.mold'), /^另存为/)
})
