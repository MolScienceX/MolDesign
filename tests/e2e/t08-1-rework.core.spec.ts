import { copyFile, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { test, expect, type ElectronApplication, type Page, type TestInfo } from '@playwright/test'
import { closeApps, isBrowser, launchApp } from './helpers'
import { exportSvg, openFile } from './helpers/documentStyle'

test.afterEach(closeApps)

const fixture = path.resolve('tests/fixtures/equipment/equipment.mold')

async function sampleCopy(info: TestInfo, name = 'equipment.mold'): Promise<string> {
  const copy = info.outputPath(name)
  await copyFile(path.resolve('tests/fixtures/equipment', name), copy)
  return copy
}
const equipment = (page: Page) => page.locator('[data-equipment-id]')
const snapshot = (page: Page) => equipment(page).evaluateAll((nodes) => nodes.map((node) => Object.fromEntries(
  ['id', 'kind', 'x', 'y', 'scale', 'angle'].map((key) => [key, node.getAttribute(`data-equipment-${key}`)]),
)))
const find = (page: Page, kind: string) => page.locator(`[data-equipment-kind="${kind}"]`)

async function exportPng(page: Page, app: ElectronApplication, file: string): Promise<Buffer> {
  await app.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: target })
  }, file)
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: '文件 ▸', exact: true }).click()
  await page.locator('.full-menu-popup').getByRole('button', { name: /^导出 ▸$/ }).click()
  await page.locator('.full-menu-popup').getByRole('button', { name: '导出图片 PNG', exact: true }).click()
  await expect.poll(async () => (await readFile(file).catch(() => Buffer.alloc(0))).length).toBeGreaterThan(0)
  return readFile(file)
}

function pngSize(bytes: Buffer): { width: number; height: number } {
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
}

test('T08.1 rework: approved source geometry and selected-equipment SVG/PNG export', async ({}, info) => {
  test.setTimeout(180_000)
  test.skip(isBrowser(), '桌面原生导出')
  const { page, app } = await launchApp()
  await openFile(page, app, await sampleCopy(info))
  await page.waitForTimeout(500)
  await page.locator('.left-tool-panel').getByTestId('mold-select-rectangle').click()
  await find(page, 'round-bottom-flask').locator('.equipment-body').click()
  await expect(find(page, 'round-bottom-flask')).toHaveAttribute('data-equipment-selected', 'true')

  const source = await readFile('packages/core/src/assets/equipment/round-bottom-flask.svg', 'utf8')
  const svg = await exportSvg(page, app, info.outputPath('only-flask.svg'))
  const reading = await page.evaluate(({ svgText, sourceText }) => {
    const parse = (text: string) => new DOMParser().parseFromString(text, 'image/svg+xml')
    const sourceRoot = parse(sourceText)
    const exportRoot = parse(svgText)
    const group = exportRoot.querySelector('[data-equipment-kind="round-bottom-flask"]')!
    return {
      kinds: [...exportRoot.querySelectorAll('[data-equipment-kind]')].map((node) => node.getAttribute('data-equipment-kind')),
      bonds: new Set([...exportRoot.querySelectorAll('[data-bondid]')].map((node) => node.getAttribute('data-bondid'))).size,
      sourcePaths: [...sourceRoot.querySelectorAll('path')].map((node) => node.getAttribute('d')),
      exportPaths: [...group.querySelectorAll('path')].map((node) => node.getAttribute('d')),
      sourceEllipses: [...sourceRoot.querySelectorAll('ellipse')].map((node) => node.outerHTML.replace(/ id="[^"]+"/g, '')),
      exportEllipses: [...group.querySelectorAll('ellipse')].map((node) => node.outerHTML.replace(/ id="[^"]+"/g, '')),
      transform: group.getAttribute('transform'),
      fillRef: group.querySelector('g[fill^="url("]')?.getAttribute('fill'),
    }
  }, { svgText: svg, sourceText: source })
  expect(reading.kinds).toEqual(['round-bottom-flask'])
  expect(reading.bonds).toBe(0)
  expect(reading.exportPaths).toEqual(reading.sourcePaths)
  expect(reading.exportEllipses).toHaveLength(2)
  expect(reading.exportEllipses).toEqual(reading.sourceEllipses)
  expect(reading.transform).toContain('rotate(15)')
  expect(reading.transform).toMatch(/scale\(/)
  expect(reading.fillRef).toMatch(/^url\(#equipment-.*-glass-fill\)$/)

  const selectedPng = await exportPng(page, app!, info.outputPath('only-flask.png'))
  const selectedSize = pngSize(selectedPng)

  const canvasBox = (await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').boundingBox())!
  await page.mouse.click(canvasBox.x + 40, canvasBox.y + 40)
  await page.keyboard.press('Control+a')
  await page.waitForTimeout(300)
  await expect(equipment(page)).toHaveCount(2)
  const molecularSvg = await exportSvg(page, app, info.outputPath('only-molecule.svg'))
  const molecular = await page.evaluate((svgText) => {
    const root = new DOMParser().parseFromString(svgText, 'image/svg+xml')
    return {
      kinds: [...root.querySelectorAll('[data-equipment-kind]')].length,
      bonds: new Set([...root.querySelectorAll('[data-bondid]')].map((node) => node.getAttribute('data-bondid'))).size,
    }
  }, molecularSvg)
  expect(molecular.kinds).toBe(0)
  expect(molecular.bonds).toBe(6)

  await page.mouse.click(canvasBox.x + 40, canvasBox.y + 40)
  await page.waitForTimeout(300)
  expect(await equipment(page).locator('[data-equipment-selected="true"]').count()).toBe(0)
  const fullSvg = await exportSvg(page, app, info.outputPath('full.svg'))
  const full = await page.evaluate((svgText) => {
    const root = new DOMParser().parseFromString(svgText, 'image/svg+xml')
    return {
      kinds: [...root.querySelectorAll('[data-equipment-kind]')].map((node) => node.getAttribute('data-equipment-kind')),
      bonds: new Set([...root.querySelectorAll('[data-bondid]')].map((node) => node.getAttribute('data-bondid'))).size,
    }
  }, fullSvg)
  expect(full.kinds).toEqual(['round-bottom-flask', 'distillation-head'])
  expect(full.bonds).toBe(6)
  const headSource = await readFile('packages/core/src/assets/equipment/distillation-head.svg', 'utf8')
  const headGeometry = await page.evaluate(({ svgText, sourceText }) => {
    const parse = (text: string) => new DOMParser().parseFromString(text, 'image/svg+xml')
    const sourceRoot = parse(sourceText)
    const group = parse(svgText).querySelector('[data-equipment-kind="distillation-head"]')!
    return {
      sourcePaths: [...sourceRoot.querySelectorAll('path')].map((node) => node.getAttribute('d')),
      exportPaths: [...group.querySelectorAll('path')].map((node) => node.getAttribute('d')),
      ellipses: group.querySelectorAll('ellipse').length,
      joints: group.querySelectorAll('[data-joint-type]').length,
    }
  }, { svgText: fullSvg, sourceText: headSource })
  expect(headGeometry.exportPaths).toEqual(headGeometry.sourcePaths)
  expect(headGeometry.ellipses).toBe(4)
  expect(headGeometry.joints).toBe(3)
  const fullPng = await exportPng(page, app!, info.outputPath('full.png'))
  expect(pngSize(fullPng)).not.toEqual(selectedSize)
  await writeFile(info.outputPath('selection-reading.json'), JSON.stringify({ reading, selectedSize, fullSize: pngSize(fullPng) }, null, 2))
})

test('T08.1 rework: rotation commits once and Esc/pointercancel cancel preview', async ({}, info) => {
  test.setTimeout(120_000)
  const { page, app } = await launchApp()
  await openFile(page, app, await sampleCopy(info))
  await page.waitForTimeout(400)
  await page.locator('.left-tool-panel').getByTestId('mold-select-rectangle').click()
  await find(page, 'round-bottom-flask').locator('.equipment-body').click()
  const original = await snapshot(page)
  const rotate = page.locator('[data-equipment-handle="rotate"]')
  await rotate.click()
  await page.waitForTimeout(200)
  const clicked = await snapshot(page)
  expect(clicked[0].angle).toBe('30')
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(200)
  expect((await snapshot(page))[0].angle).toBe('15')
  await page.keyboard.press('Control+y')
  await page.waitForTimeout(200)
  expect((await snapshot(page))[0].angle).toBe('30')

  await page.keyboard.press('Control+z')
  await page.waitForTimeout(200)
  const beforeEsc = await snapshot(page)
  const box = (await rotate.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + 32, box.y + box.height / 2 + 13, { steps: 6 })
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await page.waitForTimeout(250)
  expect(await snapshot(page)).toEqual(beforeEsc)
  expect((await page.title()).startsWith('*')).toBe(false)

  const beforeCancel = await snapshot(page)
  const box2 = (await rotate.boundingBox())!
  await page.mouse.move(box2.x + box2.width / 2, box2.y + box2.height / 2)
  await page.mouse.down()
  await page.mouse.move(box2.x + box2.width / 2 + 24, box2.y + box2.height / 2 + 8, { steps: 4 })
  await page.evaluate(() => window.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true })))
  await page.mouse.up()
  await page.waitForTimeout(250)
  expect(await snapshot(page)).toEqual(beforeCancel)
  expect(original).toEqual(beforeEsc)
})

test('T08.1 rework: same native document in two copies cannot commit rotation into B', async ({}, info) => {
  test.setTimeout(120_000)
  test.skip(isBrowser(), '桌面 Ctrl+Tab')
  const a = info.outputPath('owner-A.mold')
  const b = info.outputPath('owner-B.mold')
  await copyFile(fixture, a)
  await copyFile(fixture, b)
  const { page, app } = await launchApp()
  await openFile(page, app, a)
  await openFile(page, app, b)
  await page.getByRole('tab').filter({ hasText: /^owner-A\.mold/ }).locator('.document-tab-name').click()
  await page.waitForTimeout(350)
  await page.locator('.left-tool-panel').getByTestId('mold-select-rectangle').click()
  await find(page, 'round-bottom-flask').locator('.equipment-body').click()
  const beforeA = await snapshot(page)
  const beforeB = await page.evaluate(() => {
    const nodes = [...document.querySelectorAll('[data-equipment-id]')]
    return nodes.map((node) => node.getAttribute('data-equipment-id'))
  })
  const rotate = page.locator('[data-equipment-handle="rotate"]')
  const box = (await rotate.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + 24, box.y + box.height / 2 + 5, { steps: 5 })
  await page.keyboard.press('Control+Tab')
  await page.waitForTimeout(400)
  await page.mouse.up()
  await page.waitForTimeout(300)
  expect(await page.title()).toMatch(/^owner-B\.mold/)
  expect(await page.title()).not.toMatch(/^\*/)
  const afterB = await snapshot(page)
  expect(afterB.map((item) => item.id)).toEqual(beforeB)
  await page.getByRole('tab').filter({ hasText: /^owner-A\.mold/ }).locator('.document-tab-name').click()
  await page.waitForTimeout(350)
  expect(await snapshot(page)).toEqual(beforeA)
  await find(page, 'round-bottom-flask').locator('.equipment-body').click()
  const rotateAgain = page.locator('[data-equipment-handle="rotate"]')
  const boxAgain = (await rotateAgain.boundingBox())!
  await page.mouse.move(boxAgain.x + boxAgain.width / 2, boxAgain.y + boxAgain.height / 2)
  await page.mouse.down()
  await page.mouse.move(boxAgain.x + boxAgain.width / 2 + 20, boxAgain.y + boxAgain.height / 2 + 4, { steps: 4 })
  await page.keyboard.press('Control+Tab')
  await page.waitForTimeout(250)
  await page.keyboard.press('Control+Tab')
  await page.waitForTimeout(250)
  await page.mouse.up()
  await page.waitForTimeout(300)
  expect(await snapshot(page)).toEqual(beforeA)
  expect((await page.title()).startsWith('*')).toBe(false)
})

test('T08.1 rework: all twelve definitions register their visible interfaces', async ({}, info) => {
  test.setTimeout(120_000)
  test.skip(isBrowser(), '桌面原生样本')
  const { page, app } = await launchApp()
  await openFile(page, app, await sampleCopy(info, 'all-equipment.mold'))
  await page.waitForTimeout(500)
  const ids = await page.evaluate(() => [
    ...new Set([
      ...document.querySelectorAll<SVGElement>('[data-joint-type]'),
      ...document.querySelectorAll<SVGElement>('[data-equipment-joint]'),
    ].map((node) => node.getAttribute('data-equipment-joint') ?? node.getAttribute('id')).filter(Boolean)),
  ])
  const expected = [
    'joint-24-40-neck', 'joint-24-40-bottom', 'joint-14-20-top', 'joint-24-40-side',
    'hose-8', 'joint-24-40-left', 'joint-24-40-right', 'hose-8-upper', 'hose-8-lower',
    'joint-24-40-top', 'stopcock-8', 'joint-24-40-center', 'joint-14-20-left', 'joint-14-20-right',
  ]
  expect(ids.sort()).toEqual([...new Set(expected)].sort())
  await page.screenshot({ path: info.outputPath('all-twelve-joints.png') })
})

test('T08.1 rework Web: selected equipment, selected molecule and full SVG stay separate', async ({}, info) => {
  test.setTimeout(120_000)
  test.skip(info.project.name !== 'web-prod', '生产 Web 选择路径')
  const { page } = await launchApp()
  await openFile(page, undefined, await sampleCopy(info))
  await page.waitForTimeout(500)
  await page.locator('.left-tool-panel').getByTestId('mold-select-rectangle').click()
  await find(page, 'round-bottom-flask').locator('.equipment-body').click()
  const selected = await exportSvg(page, undefined, info.outputPath('web-flask.svg'))
  const read = (svgText: string) => page.evaluate((text) => {
    const root = new DOMParser().parseFromString(text, 'image/svg+xml')
    return {
      kinds: [...root.querySelectorAll('[data-equipment-kind]')].map((node) => node.getAttribute('data-equipment-kind')),
      bonds: new Set([...root.querySelectorAll('[data-bondid]')].map((node) => node.getAttribute('data-bondid'))).size,
    }
  }, svgText)
  expect(await read(selected)).toEqual({ kinds: ['round-bottom-flask'], bonds: 0 })

  const canvasBox = (await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').boundingBox())!
  await page.mouse.click(canvasBox.x + 40, canvasBox.y + 40)
  await page.keyboard.press('Control+a')
  await page.waitForTimeout(300)
  const molecular = await exportSvg(page, undefined, info.outputPath('web-molecule.svg'))
  expect(await read(molecular)).toEqual({ kinds: [], bonds: 6 })

  await page.mouse.click(canvasBox.x + 40, canvasBox.y + 40)
  await page.waitForTimeout(300)
  const full = await exportSvg(page, undefined, info.outputPath('web-full.svg'))
  expect(await read(full)).toEqual({ kinds: ['round-bottom-flask', 'distillation-head'], bonds: 6 })
})

test('T08.1 rework: plate, equipment and full document selection stay separate', async ({}, info) => {
  test.setTimeout(120_000)
  test.skip(isBrowser(), '桌面原生导出')
  const mixed = await sampleCopy(info, 'mixed-plate-equipment.mold')
  const { page, app } = await launchApp()
  await openFile(page, app, mixed)
  await page.waitForTimeout(500)
  await page.locator('.left-tool-panel').getByTestId('mold-select-rectangle').click()
  const plateBox = (await page.locator('[data-plate-id] rect').first().boundingBox())!
  await page.mouse.click(plateBox.x + plateBox.width / 2, plateBox.y + plateBox.height / 2)
  const plateSvg = await exportSvg(page, app, info.outputPath('plate-only.svg'))
  expect(plateSvg).toContain('tlc-plate')
  expect(plateSvg).not.toContain('data-equipment-kind')

  const equipmentBox = (await page.locator('[data-equipment-id]').first().boundingBox())!
  await page.mouse.click(equipmentBox.x + equipmentBox.width / 2, equipmentBox.y + equipmentBox.height / 2)
  const equipmentSvg = await exportSvg(page, app, info.outputPath('equipment-only-mixed.svg'))
  expect(equipmentSvg).toContain('data-equipment-kind="round-bottom-flask"')
  expect(equipmentSvg).not.toContain('tlc-plate')

  const canvasBox = (await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').boundingBox())!
  await page.mouse.click(canvasBox.x + 40, canvasBox.y + 40)
  const fullSvg = await exportSvg(page, app, info.outputPath('mixed-full.svg'))
  expect(fullSvg).toContain('tlc-plate')
  expect(fullSvg).toContain('data-equipment-kind="round-bottom-flask"')
  expect(fullSvg).toContain('bracket-path')
})

test('T08.4: palette, canvas and export use the same twelve local vector illustrations', async ({}, info) => {
  test.setTimeout(120_000)
  const { page, app } = await launchApp()
  await openFile(page, app, await sampleCopy(info, 'all-equipment.mold'))
  await expect(equipment(page)).toHaveCount(12)
  const svg = await exportSvg(page, app, info.outputPath('all-illustrations.svg'))
  await page.locator('.left-tool-panel').getByTestId('mold-template-exp').click({ delay: 550 })
  await page.getByTestId('experimental-category-equipment').click()
  const grid = page.getByTestId('experimental-equipment-grid')
  await expect(grid.locator('.experimental-equipment-glyph')).toHaveCount(12)
  await grid.screenshot({ path: info.outputPath('illustration-palette.png') })

  const reading = await page.evaluate((xml) => {
    const exported = new DOMParser().parseFromString(xml, 'image/svg+xml')
    const ids: string[] = []
    const missing: string[] = []
    const inspect = (owner: Element) => {
      const local = Array.from(owner.querySelectorAll('[id]'), (node) => node.id)
      ids.push(...local)
      for (const element of owner.querySelectorAll('[fill^="url("]')) {
        const fill = element.getAttribute('fill')!
        const target = /^url\(#([^)]+)\)/.exec(fill)?.[1]
        if (!target || !local.includes(target)) missing.push(fill)
      }
      return Array.from(owner.querySelectorAll('[data-equipment] path'), (node) => node.getAttribute('d'))
    }
    const paths = Array.from(document.querySelectorAll('[data-equipment-kind]'), (item) => {
      const kind = item.getAttribute('data-equipment-kind')
      const tile = document.querySelector(`[data-testid="experimental-equipment-${kind}"]`)!
      const group = exported.querySelector(`[data-equipment-kind="${kind}"]`)!
      return { kind, palette: inspect(tile), canvas: inspect(item), exported: inspect(group) }
    })
    return {
      paths, missing,
      duplicates: ids.length - new Set(ids).size,
      overlays: exported.querySelectorAll('[data-joint-sensor], [data-equipment-handle], [data-equipment-snap-indicator], .equipment-selection').length,
    }
  }, svg)
  expect(reading.paths).toHaveLength(12)
  expect(reading.duplicates).toBe(0)
  expect(reading.missing).toEqual([])
  expect(reading.overlays).toBe(0)
  for (const item of reading.paths) {
    const source = await readFile(`packages/core/src/assets/equipment/${item.kind}.svg`, 'utf8')
    const paths = Array.from(source.matchAll(/<path\s[^>]*\sd="([^"]+)"/g), ([, d]) => d)
    expect(paths.length).toBeGreaterThan(0)
    expect(item.palette).toEqual(paths)
    expect(item.canvas).toEqual(paths)
    expect(item.exported).toEqual(paths)
  }
})
