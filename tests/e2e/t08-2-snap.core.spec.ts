import { copyFile, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import { closeApps, isBrowser, launchApp } from './helpers'
import { exportSvg, openFile, saveMold } from './helpers/documentStyle'
import { strFromU8, unzipSync } from 'fflate'

test.afterEach(closeApps)

const fixture = path.resolve('tests/fixtures/equipment/equipment.mold')
async function sampleFile(info: { outputPath: (name: string) => string }) {
  const file = info.outputPath('seed-copy.mold')
  await copyFile(fixture, file)
  return file
}
const equipment = (page: Page) => page.locator('[data-equipment-id]')
const byKind = (page: Page, kind: string) => page.locator(`[data-equipment-kind="${kind}"]`)
const joint = (page: Page, equipmentId: string, jointId: string) => page.locator(`[data-joint-equipment="${equipmentId}"][data-joint-sensor="${jointId}"]`)

async function ids(page: Page) {
  return page.locator('[data-equipment-id]').evaluateAll((nodes) => Object.fromEntries(nodes.map((node) => [node.getAttribute('data-equipment-kind'), node.getAttribute('data-equipment-id')])))
}

async function world(page: Page, equipmentId: string, jointId: string) {
  const value = await joint(page, equipmentId, jointId).getAttribute('data-joint-world')
  const [x, y] = value!.split(' ').map(Number)
  return { x, y }
}

async function state(page: Page, equipmentId: string) {
  return page.locator(`[data-equipment-id="${equipmentId}"]`).evaluate((node) => ({
    x: Number(node.getAttribute('data-equipment-x')),
    y: Number(node.getAttribute('data-equipment-y')),
    scale: Number(node.getAttribute('data-equipment-scale')),
    angle: Number(node.getAttribute('data-equipment-angle')),
  }))
}

async function center(page: Page, locator: ReturnType<Page['locator']>) {
  const box = (await locator.boundingBox())!
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, box }
}

async function dragBodyTo(page: Page, equipmentId: string, target: { x: number; y: number }) {
  const body = page.locator(`[data-equipment-id="${equipmentId}"] .equipment-body`)
  const from = (await body.boundingBox())!
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(target.x, target.y, { steps: 8 })
  await page.mouse.up()
  await page.waitForTimeout(250)
}

async function moveAway(page: Page, equipmentId: string, dx = 190, dy = 110) {
  const body = (await page.locator(`[data-equipment-id="${equipmentId}"] .equipment-body`).boundingBox())!
  await dragBodyTo(page, equipmentId, { x: body.x + body.width / 2 + dx, y: body.y + body.height / 2 + dy })
}

async function dragJointNear(page: Page, movingId: string, movingJoint: string, targetId: string, targetJoint: string, offset: { x: number; y: number }) {
  const source = await center(page, joint(page, movingId, movingJoint))
  const target = await center(page, joint(page, targetId, targetJoint))
  const body = (await page.locator(`[data-equipment-id="${movingId}"] .equipment-body`).boundingBox())!
  const start = { x: body.x + body.width / 2, y: body.y + body.height / 2 }
  const end = { x: start.x + target.x - source.x + offset.x, y: start.y + target.y - source.y + offset.y }
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(end.x, end.y, { steps: 10 })
  return { start, end }
}

async function finishDrag(page: Page) {
  await page.mouse.up()
  await page.waitForTimeout(300)
}

test('T08.2: flask neck receives head bottom, snap is one history step and survives reopen', async ({}, info) => {
  test.setTimeout(180_000)
  const { page, app } = await launchApp()
  await openFile(page, app, await sampleFile(info))
  await page.waitForTimeout(500)
  await page.locator('.left-tool-panel').getByTestId('mold-select-rectangle').click()
  const idsByKind = await ids(page)
  const flask = idsByKind['round-bottom-flask']
  const head = idsByKind['distillation-head']
  // The transparent hit areas must not draw a frame around the assembly.
  const hitAreas = page.locator('.equipment-body > rect[pointer-events="all"]')
  await expect(hitAreas).toHaveCount(2)
  for (const hitArea of await hitAreas.all()) await expect(hitArea).toHaveCSS('stroke', 'none')
  await moveAway(page, head)
  const beforeFlask = await world(page, flask, 'joint-24-40-neck')
  const beforeHead = await state(page, head)

  await dragJointNear(page, head, 'joint-24-40-bottom', flask, 'joint-24-40-neck', { x: 4, y: 0 })
  await expect(page.locator(`[data-equipment-id="${head}"]`)).toHaveAttribute('data-equipment-snap-target', flask)
  await page.screenshot({ path: info.outputPath('snap-preview.png') })
  await finishDrag(page)
  const afterFlask = await world(page, flask, 'joint-24-40-neck')
  const afterHead = await world(page, head, 'joint-24-40-bottom')
  expect(afterFlask.x).toBeCloseTo(afterHead.x, 6)
  expect(afterFlask.y).toBeCloseTo(afterHead.y, 6)
  expect((await state(page, head)).angle).toBeCloseTo(15, 6)
  expect(afterFlask).toEqual(beforeFlask)
  expect(await state(page, head)).not.toEqual(beforeHead)

  await page.keyboard.press('Control+z')
  await page.waitForTimeout(250)
  expect(await state(page, head)).toEqual(beforeHead)
  await page.keyboard.press('Control+y')
  await page.waitForTimeout(250)
  expect(await world(page, head, 'joint-24-40-bottom')).toEqual(afterHead)

  if (!isBrowser()) {
    const file = info.outputPath('snap-positive.mold')
    await saveMold(page, app!, file, /^另存为/)
    const files = unzipSync(new Uint8Array(await readFile(file)))
    const graphics = JSON.parse(strFromU8(files['graphics.json']))
    expect(graphics.equipment).toHaveLength(2)
    await page.locator('.document-tab.active .document-tab-close').click()
    await page.waitForTimeout(300)
    await openFile(page, app, file)
    await page.waitForTimeout(400)
    expect(await world(page, head, 'joint-24-40-bottom')).toEqual(afterHead)
  }
  const direction = async (equipmentId: string, jointId: string) => (await joint(page, equipmentId, jointId).getAttribute('data-joint-direction'))!.split(' ').map(Number)
  const [fdx, fdy] = await direction(flask, 'joint-24-40-neck')
  const [hdx, hdy] = await direction(head, 'joint-24-40-bottom')
  const afterHeadState = await state(page, head)
  const angleDeg = Math.acos(Math.max(-1, Math.min(1, fdx * hdx + fdy * hdy))) * 180 / Math.PI
  expect(angleDeg).toBeCloseTo(180, 2)
  await writeFile(info.outputPath('snap-reading.json'), JSON.stringify({ flaskId: flask, headId: head, beforeFlask, afterFlask, beforeHead, afterHead, afterHeadState, targetJoint: 'joint-24-40-neck', sourceJoint: 'joint-24-40-bottom', angleDeg, distance: Math.hypot(afterFlask.x - afterHead.x, afterFlask.y - afterHead.y) }, null, 2))
  const canvasBox = (await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').boundingBox())!
  await page.mouse.click(canvasBox.x + 40, canvasBox.y + 40)
  const svgText = await exportSvg(page, app, info.outputPath('snapped-full.svg'))
  expect(svgText).toContain('data-equipment-kind="round-bottom-flask"')
  expect(svgText).toContain('data-equipment-kind="distillation-head"')
  expect(new Set([...svgText.matchAll(/data-bondid="([^"]+)"/g)].map((match) => match[1])).size).toBe(6)
  const headBeforeSeparation = await state(page, head)
  await moveAway(page, flask, -160, 70)
  expect(await state(page, head)).toEqual(headBeforeSeparation)
})

test('T08.2: reverse drag from flask neck to head bottom also snaps', async ({}, info) => {
  test.setTimeout(120_000)
  const { page, app } = await launchApp()
  await openFile(page, app, await sampleFile(info))
  await page.waitForTimeout(400)
  await page.locator('.left-tool-panel').getByTestId('mold-select-rectangle').click()
  const idsByKind = await ids(page)
  const flask = idsByKind['round-bottom-flask']
  const head = idsByKind['distillation-head']
  await moveAway(page, head)
  const beforeHead = await world(page, head, 'joint-24-40-bottom')
  await dragJointNear(page, flask, 'joint-24-40-neck', head, 'joint-24-40-bottom', { x: -4, y: 0 })
  await expect(page.locator(`[data-equipment-id="${flask}"]`)).toHaveAttribute('data-equipment-snap-target', head)
  await finishDrag(page)
  expect(await world(page, flask, 'joint-24-40-neck')).toEqual(beforeHead)
  expect(await world(page, head, 'joint-24-40-bottom')).toEqual(beforeHead)
})

test('T08.2: rotated, scaled and 2x zoomed equipment still snaps', async ({}, info) => {
  test.setTimeout(120_000)
  const { page, app } = await launchApp()
  await openFile(page, app, await sampleFile(info))
  await page.waitForTimeout(400)
  await page.locator('.left-tool-panel').getByTestId('mold-select-rectangle').click()
  const idsByKind = await ids(page)
  const flask = idsByKind['round-bottom-flask']
  const head = idsByKind['distillation-head']
  await moveAway(page, head)
  await byKind(page, 'distillation-head').locator('.equipment-body').click()
  await page.keyboard.press(']')
  await page.keyboard.press('+')
  expect((await state(page, head)).angle).toBe(15)
  expect((await state(page, head)).scale).toBeGreaterThan(1)
  const radiusBefore = Number(await joint(page, flask, 'joint-24-40-neck').getAttribute('data-joint-radius-screen'))
  const zoom = page.locator('.bottom-view-bar').getByTestId('mold-zoom-in')
  let ratio = 1
  for (let index = 0; index < 20 && ratio < 2; index += 1) {
    await zoom.click()
    await page.waitForTimeout(120)
    ratio = Number(await joint(page, flask, 'joint-24-40-neck').getAttribute('data-joint-radius-screen')) / radiusBefore
  }
  expect(ratio).toBeGreaterThan(1.9)
  await dragJointNear(page, head, 'joint-24-40-bottom', flask, 'joint-24-40-neck', { x: 5, y: 0 })
  await finishDrag(page)
  expect(await world(page, head, 'joint-24-40-bottom')).toEqual(await world(page, flask, 'joint-24-40-neck'))
})

test('T08.2: outer wall and hotplate surface do not snap', async ({}, info) => {
  test.setTimeout(150_000)
  const { page, app } = await launchApp()
  await openFile(page, app, await sampleFile(info))
  await page.waitForTimeout(400)
  await page.locator('.left-tool-panel').getByTestId('mold-select-rectangle').click()
  const idsByKind = await ids(page)
  const flask = idsByKind['round-bottom-flask']
  const head = idsByKind['distillation-head']
  await moveAway(page, head)
  const flaskBody = (await page.locator(`[data-equipment-id="${flask}"] .equipment-body`).boundingBox())!
  const headBody = (await page.locator(`[data-equipment-id="${head}"] .equipment-body`).boundingBox())!
  await page.mouse.move(headBody.x + headBody.width / 2, headBody.y + headBody.height / 2)
  await page.mouse.down()
  await page.mouse.move(flaskBody.x + flaskBody.width * 0.35, flaskBody.y + flaskBody.height * 0.9, { steps: 8 })
  expect(await page.locator(`[data-equipment-id="${head}"]`).getAttribute('data-equipment-snap-target')).toBeNull()
  await page.screenshot({ path: info.outputPath('snap-negative-wall.png') })
  await page.mouse.up()
  await page.waitForTimeout(250)
  expect(await world(page, head, 'joint-24-40-bottom')).not.toEqual(await world(page, flask, 'joint-24-40-neck'))
  if (!isBrowser()) {
    const negative = info.outputPath('snap-negative.mold')
    await saveMold(page, app!, negative, /^另存为/)
    await page.locator('.document-tab.active .document-tab-close').click()
    await page.waitForTimeout(300)
    await openFile(page, app, negative)
    await page.waitForTimeout(400)
    expect((await ids(page))['round-bottom-flask']).toBeTruthy()
  }
})

async function dropKind(page: Page, kind: string, x: number, y: number) {
  await page.locator('.left-tool-panel').getByTestId('mold-template-exp').click({ delay: 550 })
  await page.getByTestId('experimental-category-equipment').click()
  const tile = page.getByTestId(`experimental-equipment-${kind}`)
  const tileBox = (await tile.boundingBox())!
  await page.mouse.move(tileBox.x + tileBox.width / 2, tileBox.y + tileBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(x, y, { steps: 8 })
  await page.mouse.up()
  await page.waitForTimeout(350)
}

test('T08.2: hotplate surface does not snap to a joint', async ({}, info) => {
  test.setTimeout(150_000)
  const { page, app } = await launchApp()
  await openFile(page, app, await sampleFile(info))
  await page.waitForTimeout(500)
  await page.locator('.left-tool-panel').getByTestId('mold-select-rectangle').click()
  const idsByKind = await ids(page)
  const head = idsByKind['distillation-head']
  await moveAway(page, head, 120, 90)
  const canvas = (await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').boundingBox())!
  await dropKind(page, 'hotplate', canvas.x + 980, canvas.y + 590)
  const hotplate = (await ids(page))['hotplate']
  expect(hotplate).toBeTruthy()
  await moveAway(page, head, 40, 60)
  const hotBody = (await page.locator(`[data-equipment-id="${hotplate}"] .equipment-body`).boundingBox())!
  const headBody = (await page.locator(`[data-equipment-id="${head}"] .equipment-body`).boundingBox())!
  await page.mouse.move(headBody.x + headBody.width / 2, headBody.y + headBody.height / 2)
  await page.mouse.down()
  await page.mouse.move(hotBody.x + hotBody.width / 2, hotBody.y + hotBody.height * 0.2, { steps: 8 })
  expect(await page.locator(`[data-equipment-id="${head}"]`).getAttribute('data-equipment-snap-target')).toBeNull()
  await page.mouse.up()
  await page.waitForTimeout(250)
})

test('T08.2: side joint snaps to a newly placed condenser left endpoint and separates again', async ({}, info) => {
  test.setTimeout(180_000)
  const { page, app } = await launchApp()
  await openFile(page, app, await sampleFile(info))
  await page.waitForTimeout(500)
  await page.locator('.left-tool-panel').getByTestId('mold-select-rectangle').click()
  const idsByKind = await ids(page)
  const head = idsByKind['distillation-head']
  await moveAway(page, head, 120, 90)
  const canvas = (await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').boundingBox())!
  await dropKind(page, 'condenser', canvas.x + 1010, canvas.y + 650)
  const condenser = (await ids(page))['condenser']
  expect(condenser).toBeTruthy()
  await moveAway(page, head, -100, 120)
  const beforeHead = await world(page, head, 'joint-24-40-side')
  await dragJointNear(page, head, 'joint-24-40-side', condenser, 'joint-24-40-left', { x: -4, y: 0 })
  await finishDrag(page)
  expect(await world(page, head, 'joint-24-40-side')).toEqual(await world(page, condenser, 'joint-24-40-left'))
  await moveAway(page, head, 130, 60)
  expect(await world(page, head, 'joint-24-40-side')).not.toEqual(beforeHead)
})

test('T08.2: just outside the joint radius does not snap or move the target', async ({}, info) => {
  test.setTimeout(120_000)
  const { page, app } = await launchApp()
  await openFile(page, app, await sampleFile(info))
  await page.waitForTimeout(500)
  await page.locator('.left-tool-panel').getByTestId('mold-select-rectangle').click()
  const idsByKind = await ids(page)
  const flask = idsByKind['round-bottom-flask']
  const head = idsByKind['distillation-head']
  await moveAway(page, head)
  const radius = Number(await joint(page, flask, 'joint-24-40-neck').getAttribute('data-joint-radius-screen'))
  const targetBefore = await world(page, flask, 'joint-24-40-neck')
  await dragJointNear(page, head, 'joint-24-40-bottom', flask, 'joint-24-40-neck', { x: radius + 7, y: 0 })
  await expect(page.locator(`[data-equipment-id="${head}"]`)).not.toHaveAttribute('data-equipment-snap-target', flask)
  await finishDrag(page)
  expect(await world(page, flask, 'joint-24-40-neck')).toEqual(targetBefore)
  expect(await world(page, head, 'joint-24-40-bottom')).not.toEqual(targetBefore)
})

test('T08.2: 仅校正角度也要提交，可单独撤销和重做', async ({}, info) => {
  const { page, app } = await launchApp()
  await openFile(page, app, await sampleFile(info))
  await page.locator('.left-tool-panel').getByTestId('mold-select-rectangle').click()
  const equipmentIds = await ids(page)
  const head = equipmentIds['distillation-head']
  const flask = equipmentIds['round-bottom-flask']
  await moveAway(page, head)
  await dragJointNear(page, head, 'joint-24-40-bottom', flask, 'joint-24-40-neck', { x: 3, y: 0 })
  await finishDrag(page)
  const aligned = await state(page, head)
  expect(aligned.angle).toBeCloseTo(15, 6)

  const handle = await center(page, page.locator('[data-equipment-handle="rotate"]'))
  await page.mouse.move(Math.round(handle.x), Math.round(handle.y))
  await page.mouse.down()
  await page.mouse.move(Math.round(handle.x) + 3, Math.round(handle.y), { steps: 3 })
  await finishDrag(page)
  const tilted = await state(page, head)
  expect(tilted.angle).toBeCloseTo(19.5, 6)

  const body = await center(page, byKind(page, 'distillation-head').locator('.equipment-body'))
  await page.mouse.move(body.x, body.y)
  await page.mouse.down()
  await page.mouse.move(body.x + 2, body.y)
  await expect(page.locator('[data-equipment-snap-indicator]')).toBeVisible()
  await finishDrag(page)
  expect(await state(page, head)).toEqual(aligned)
  await page.keyboard.press('Control+z')
  await expect.poll(() => state(page, head)).toEqual(tilted)
  await page.keyboard.press('Control+y')
  await expect.poll(() => state(page, head)).toEqual(aligned)
})

test('T08.2: 其他指针点手柄不能接管吸附中的器材', async ({}, info) => {
  const { page, app } = await launchApp()
  await openFile(page, app, await sampleFile(info))
  await page.locator('.left-tool-panel').getByTestId('mold-select-rectangle').click()
  const equipmentIds = await ids(page)
  const head = equipmentIds['distillation-head']
  await moveAway(page, head)
  const before = await state(page, head)
  await dragJointNear(page, head, 'joint-24-40-bottom', equipmentIds['round-bottom-flask'], 'joint-24-40-neck', { x: 3, y: 0 })
  const indicator = page.locator('[data-equipment-snap-indicator]')
  await expect(indicator).toBeVisible()
  await page.locator('[data-equipment-handle="rotate"]').evaluate(handle => {
    const pointer = { pointerId: 87, pointerType: 'touch', bubbles: true }
    handle.dispatchEvent(new PointerEvent('pointerdown', pointer))
    handle.dispatchEvent(new PointerEvent('pointerup', pointer))
  })
  await expect(indicator).toBeVisible()
  await page.keyboard.press('Escape')
  await finishDrag(page)
  expect(await state(page, head)).toEqual(before)
})
