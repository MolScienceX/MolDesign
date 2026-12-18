import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { strFromU8, unzipSync } from 'fflate'
import { clearInitialPlateSpots, closeApps, launchApp } from './helpers'
import { exportSvg, openFile, saveMold } from './helpers/documentStyle'

test.afterEach(closeApps)

const plateState = (page: Page) => page.evaluate(() => {
  const node = document.querySelector<SVGGElement>('[data-plate-id]')
  return {
    x: Number(node?.getAttribute('data-plate-x')),
    y: Number(node?.getAttribute('data-plate-y')),
    width: Number(node?.getAttribute('data-plate-width')),
    height: Number(node?.getAttribute('data-plate-height')),
    columns: Number(node?.getAttribute('data-plate-columns')),
  }
})

const spots = (page: Page) => page.evaluate(() => [...document.querySelectorAll<SVGGElement>('[data-spot-id]')].map((node) => ({
  lane: Number(node.getAttribute('data-lane-index')),
  rf: Number(node.getAttribute('data-rf')),
})))

const openTlc = async (page: Page) => {
  await page.getByTestId('mold-template-exp').click({ delay: 550 })
  await page.getByTestId('experimental-category-tlc').click()
  return page.getByTestId('experimental-tlc-plate')
}

const dragPlateTo = async (page: Page, tile: ReturnType<Page['getByTestId']>, x: number, y: number, columns = 2) => {
  const tb = (await tile.boundingBox())!
  await page.mouse.move(tb.x + tb.width / 2, tb.y + tb.height / 2)
  await page.mouse.down()
  await page.mouse.move(x, y, { steps: 6 })
  if (columns === 2) await page.mouse.wheel(0, 100)
  await expect(page.getByTestId('tlc-aspect-preview')).toHaveAttribute('data-columns', String(columns))
  await page.mouse.up()
  await page.waitForTimeout(350)
}

async function useEnglish(page: Page, app: Awaited<ReturnType<typeof launchApp>>['app']) {
  await page.locator('.menu-hamburger').click()
  await page.getByTestId('menu-group-language').click()
  await page.getByTestId('menu-language-en').click()
  await page.locator('.menu-hamburger').click()
  if (app) {
    await closeApps()
    const next = await launchApp()
    return next
  }
  await page.reload()
  await page.waitForTimeout(600)
  return { page, app }
}

test('T08.3 rework: English TLC preview, dropped title and export use lane/lanes', async ({}, info) => {
  test.setTimeout(180_000)
  let { page, app } = await launchApp()
  const english = await useEnglish(page, app)
  page = english.page
  app = english.app
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  const canvas = (await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').boundingBox())!
  let tile = await openTlc(page)
  let box = (await tile.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(canvas.x + 280, canvas.y + 330)
  const preview = page.getByTestId('tlc-aspect-preview')
  await expect(preview).toContainText('1 lane')
  await expect(preview).not.toContainText('1 lanes')
  await expect(preview).not.toContainText('列')
  await page.mouse.up()
  await page.waitForTimeout(350)
  await expect(page.locator('.tlc-plate-label')).toHaveText('TLC · 1 lane')

  tile = await openTlc(page)
  box = (await tile.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(canvas.x + 500, canvas.y + 330)
  await page.mouse.wheel(0, 100)
  await expect(preview).toContainText('2 lanes')
  await expect(preview).not.toContainText('列')
  await page.mouse.up()
  await page.waitForTimeout(350)
  const labels = page.locator('.tlc-plate-label')
  await expect(labels).toHaveCount(2)
  await expect(labels.nth(0)).toHaveText('TLC · 1 lane')
  await expect(labels.nth(1)).toHaveText('TLC · 2 lanes')
  await page.screenshot({ path: info.outputPath('en-dropped.png') })

  const svgFile = info.outputPath('en-dropped.svg')
  if (app) {
    await app.evaluate(({ dialog }, target) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: target })
    }, svgFile)
  }
  const downloading = app ? undefined : page.waitForEvent('download', { timeout: 15_000 })
  await page.locator('.menu-hamburger').click()
  await page.locator('.menu-primary button').filter({ hasText: 'File' }).first().click()
  const popup = page.locator('.full-menu-popup')
  await expect(popup).toContainText('Export')
  await popup.getByRole('button', { name: /^Export/ }).click()
  await popup.getByRole('button', { name: 'Export SVG', exact: true }).click()
  if (downloading) {
    const dialog = page.getByRole('dialog', { name: 'Save file' })
    await dialog.locator('input[name="filename"]').fill('en-dropped.svg')
    await dialog.getByRole('button', { name: 'Download', exact: true }).click()
    await (await downloading).saveAs(svgFile)
  }
  await expect.poll(() => readFile(svgFile, 'utf8').catch(() => '')).toContain('TLC · 1 lane')
  const svg = await readFile(svgFile, 'utf8')
  expect(svg).toContain('TLC · 2 lanes')
  expect(svg).not.toContain('1 lanes')
  expect(svg).not.toContain('列')
})
test('T08.3 rework: pure drag reaches 1, 2, 3 lanes and release matches preview', async ({}, info) => {
  test.setTimeout(150_000)
  const { page } = await launchApp()
  const canvas = (await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').boundingBox())!
  const tile = await openTlc(page)
  const preview = page.getByTestId('tlc-aspect-preview')
  const tb = (await tile.boundingBox())!
  await page.mouse.move(tb.x + tb.width / 2, tb.y + tb.height / 2)
  await page.mouse.down()
  await page.mouse.move(canvas.x + 300, canvas.y + 300)
  const one = { columns: await preview.getAttribute('data-columns'), width: await preview.getAttribute('data-width'), height: await preview.getAttribute('data-height') }
  await page.mouse.move(canvas.x + 368, canvas.y + 410, { steps: 5 })
  const two = { columns: await preview.getAttribute('data-columns'), width: await preview.getAttribute('data-width'), height: await preview.getAttribute('data-height') }
  await page.mouse.move(canvas.x + 394, canvas.y + 410, { steps: 5 })
  const three = { columns: await preview.getAttribute('data-columns'), width: await preview.getAttribute('data-width'), height: await preview.getAttribute('data-height') }
  expect([one.columns, two.columns, three.columns]).toEqual(['1', '2', '3'])
  await page.mouse.up()
  await page.waitForTimeout(350)
  const placed = await plateState(page)
  expect(placed.columns).toBe(3)
  expect(placed.width).toBeCloseTo(Number(three.width), 2)
  expect(placed.height).toBeCloseTo(Number(three.height), 2)
  await page.screenshot({ path: info.outputPath('pure-drag-3lanes.png') })
})

test('T08.3 rework: foreign pointer up cannot commit spot or plate drag', async ({}, info) => {
  test.setTimeout(180_000)
  const { page, app } = await launchApp()
  const canvas = (await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').boundingBox())!
  const tile = await openTlc(page)
  await dragPlateTo(page, tile, canvas.x + 350, canvas.y + 320)
  await clearInitialPlateSpots(page)
  const rect = page.locator('[data-plate-id] rect.tlc-plate')
  const box = (await rect.boundingBox())!
  await rect.click({ position: { x: box.width * 0.25, y: box.height * (0.78 - 0.5 * 0.70) }, modifiers: ['Alt'] })
  await page.waitForTimeout(300)
  const saved = info.outputPath('cancel-source.mold')
  await saveMold(page, app, saved, /^另存为/)
  await page.locator('.document-tab.active .document-tab-close').click()
  await page.waitForTimeout(300)
  await openFile(page, app, saved)
  await page.waitForTimeout(350)
  await page.locator('.left-tool-panel').getByTestId('mold-select-rectangle').click()

  const originalSpot = (await spots(page))[0]
  const spot = page.locator('[data-spot-id]').first().locator('circle.tlc-spot-hit')
  const spotBox = (await spot.boundingBox())!
  const history = await page.evaluate(() => window.ketcher!.editor.historyPtr)
  await page.mouse.move(spotBox.x + spotBox.width / 2, spotBox.y + spotBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(spotBox.x + spotBox.width / 2, spotBox.y + spotBox.height / 2 - 22, { steps: 5 })
  await page.getByTestId('mold-plate-layer').evaluate((element) => element.dispatchEvent(new PointerEvent('pointerup', { pointerId: 87, pointerType: 'touch', bubbles: true })))
  await page.waitForTimeout(100)
  const foreignSpot = (await spots(page))[0]
  expect(foreignSpot.rf).not.toBeCloseTo(originalSpot.rf, 5)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await page.waitForTimeout(250)
  expect((await spots(page))[0].rf).toBeCloseTo(originalSpot.rf, 5)
  expect(await page.title()).not.toContain('*')
  expect(await page.evaluate(() => window.ketcher!.editor.historyPtr)).toBe(history)

  const originalPlate = await plateState(page)
  const plateBox = (await rect.boundingBox())!
  await page.mouse.move(plateBox.x + plateBox.width / 2, plateBox.y + plateBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(plateBox.x + plateBox.width / 2 + 28, plateBox.y + plateBox.height / 2 + 18, { steps: 5 })
  await page.getByTestId('mold-plate-layer').evaluate((element) => element.dispatchEvent(new PointerEvent('pointerup', { pointerId: 88, pointerType: 'touch', bubbles: true })))
  await page.waitForTimeout(100)
  expect((await plateState(page)).x).not.toBeCloseTo(originalPlate.x, 5)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await page.waitForTimeout(250)
  expect(await plateState(page)).toEqual(originalPlate)
  expect(await page.title()).not.toContain('*')
  await page.screenshot({ path: info.outputPath('cancel-restored.png') })
})
