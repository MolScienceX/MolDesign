import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { strFromU8, unzipSync } from 'fflate'
import { clearInitialPlateSpots, closeApps, launchApp } from './helpers'
import { exportSvg, saveMold } from './helpers/documentStyle'

test.afterEach(closeApps)

const plateState = (page: Page) => page.evaluate(() => {
  const node = document.querySelector<SVGGElement>('[data-plate-id]')
  return {
    id: node?.getAttribute('data-plate-id') ?? null,
    width: Number(node?.getAttribute('data-plate-width')),
    height: Number(node?.getAttribute('data-plate-height')),
    columns: Number(node?.getAttribute('data-plate-columns')),
  }
})

const spots = (page: Page) => page.evaluate(() => [...document.querySelectorAll<SVGGElement>('[data-spot-id]')].map((node) => ({
  id: node.getAttribute('data-spot-id'),
  lane: Number(node.getAttribute('data-lane-index')),
  rf: Number(node.getAttribute('data-rf')),
})))

const equipment = (page: Page) => page.evaluate(() => [...document.querySelectorAll<SVGGElement>('[data-equipment-id]')].map((node) => ({
  id: node.getAttribute('data-equipment-id'),
  kind: node.getAttribute('data-equipment-kind'),
})))

const readMold = async (file: string) => {
  const files = unzipSync(new Uint8Array(await readFile(file)))
  return {
    graphics: files['graphics.json'] ? JSON.parse(strFromU8(files['graphics.json'])) : null,
    preview: files['previews/preview.svg'] ? strFromU8(files['previews/preview.svg']) : '',
  }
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

const openTlc = async (page: Page) => {
  await page.getByTestId('mold-template-exp').click({ delay: 550 })
  await page.getByTestId('experimental-category-tlc').click()
  return page.getByTestId('experimental-tlc-plate')
}

const dropPlate = async (page: Page, tile: ReturnType<Page['getByTestId']>, x: number, y: number, size: 'small' | 'large') => {
  const box = (await tile.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(x, y)
  if (size === 'small') {
    await page.mouse.wheel(0, 100)
  } else {
    await expect(page.getByTestId('tlc-aspect-preview')).toHaveAttribute('data-columns', '1')
    await page.mouse.move(x + 165, y + 265, { steps: 5 })
  }
  await expect(page.getByTestId('tlc-aspect-preview')).toHaveAttribute('data-columns', '2')
  await page.mouse.up()
  await page.waitForTimeout(300)
}

const addSpotAt = async (page: Page, lane: number, rf: number) => {
  const rect = page.locator('[data-plate-id] rect.tlc-plate')
  const box = (await rect.boundingBox())!
  await rect.click({ position: { x: box.width * (lane === 0 ? 0.25 : 0.75), y: box.height * (0.78 - rf * 0.70) }, modifiers: ['Alt'] })
  await page.waitForTimeout(220)
}

async function dropEquipment(page: Page, kind: string, x: number, y: number) {
  await page.getByTestId('mold-template-exp').click({ delay: 550 })
  await page.getByTestId('experimental-category-equipment').click()
  const tile = page.getByTestId(`experimental-equipment-${kind}`)
  const box = (await tile.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(x, y, { steps: 6 })
  await page.mouse.up()
  await page.waitForTimeout(300)
}

async function setupMixed(page: Page, app: ElectronApplication | undefined, info: { outputPath: (name: string) => string }, file: string, size: 'small' | 'large' = 'small') {
  const canvas = (await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').boundingBox())!
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  await page.waitForTimeout(260)
  await dropPlate(page, await openTlc(page), canvas.x + 300, canvas.y + 300, size)
  await clearInitialPlateSpots(page)
  await addSpotAt(page, 0, 0.65)
  await addSpotAt(page, 0, 0.25)
  await addSpotAt(page, 1, 0.70)
  await dropEquipment(page, 'round-bottom-flask', canvas.x + 760, canvas.y + 360)
  await dropEquipment(page, 'distillation-head', canvas.x + 920, canvas.y + 360)
  await page.locator('.left-tool-panel').getByTestId('mold-select-rectangle').click()
  await page.mouse.click(canvas.x + 40, canvas.y + 40)
  const data = await (async () => {
    const saved = info.outputPath(file)
    await saveMold(page, app, saved, /^另存为/)
    return saved
  })()
  return { canvas, file: data }
}

const chooseBracketTool = async (page: Page, kind: 'square' | 'round' | 'curly') => {
  if (kind !== 'square') await page.getByTestId('mold-bracket-square').click({ delay: 550 })
  await page.locator('.left-tool-panel').getByTestId(`mold-bracket-${kind}`).click()
  await expect(page.locator('.left-tool-panel')).toHaveAttribute('data-active-tool', `bracket.${kind}`)
  await expect(page.locator('.mold-bracket-layer.drawing')).toHaveCount(1)
}

test('T08.3 r2: three bracket kinds keep 2.2px visible stroke in SVG and preview', async ({}, info) => {
  test.setTimeout(180_000)
  const { page, app } = await launchApp()
  const canvas = (await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').boundingBox())!
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  await page.waitForTimeout(300)
  for (const [index, kind] of (['square', 'round', 'curly'] as const).entries()) {
    await chooseBracketTool(page, kind)
    const x = canvas.x + 220 + index * 146
    const y = canvas.y + 240
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 84, y + 110, { steps: 6 })
    await page.mouse.up()
    await expect(page.locator('[data-bracket-id]')).toHaveCount(index + 1)
  }
  await page.locator('.left-tool-panel').getByTestId('mold-select-rectangle').click()
  await page.mouse.click(canvas.x + 45, canvas.y + 46)
  await page.waitForTimeout(250)
  const canvasWidths = await page.locator('.bracket-path').evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node).strokeWidth))
  const mold = info.outputPath('three-brackets.mold')
  await saveMold(page, app, mold, /^另存为/)
  const data = await readMold(mold)
  const svg = await exportSvg(page, app, info.outputPath('three-brackets.svg'))
  await exportPng(page, app, info.outputPath('three-brackets.png'))
  const measure = async (raw: string) => page.evaluate((text) => {
    const doc = new DOMParser().parseFromString(text, 'image/svg+xml')
    const root = doc.documentElement
    return Array.from(doc.querySelectorAll('path.bracket-path'), (element) => {
      const transform = element.getAttribute('transform') ?? ''
      const stroke = Number(element.getAttribute('stroke-width'))
      const vectorEffect = element.getAttribute('vector-effect')
      const scale = vectorEffect === 'non-scaling-stroke' ? 1 : Number(transform.match(/scale\(([-.\d]+)/)?.[1] ?? 1)
      return stroke * scale * Number(root.getAttribute('width')) / Number(root.getAttribute('viewBox')?.split(/\s+/)[2])
    })
  }, raw)
  const exported = await measure(svg)
  const embedded = await measure(data.preview)
  await writeFile(info.outputPath('bracket-widths.json'), JSON.stringify({ canvasWidths, exported, embedded }, null, 2))
  expect(canvasWidths).toEqual(Array(6).fill('2.2px'))
  expect(exported).toHaveLength(6)
  expect(embedded).toHaveLength(6)
  expect(exported.concat(embedded).every((width) => Math.abs(width - 2.2) < 0.05)).toBe(true)
})

test('T08.3 r2: Delete during spot drag releases without stale preview and one undo restores A1', async ({}, info) => {
  test.setTimeout(180_000)
  const { page, app } = await launchApp()
  const { file, canvas } = await setupMixed(page, app, info, 'delete-source.mold')
  await page.locator('.left-tool-panel').getByTestId('mold-select-rectangle').click()
  await expect(page.locator('[data-spot-id]')).toHaveCount(3)
  const original = await spots(page)
  const originalEquipment = await equipment(page)
  expect(original[0].rf).toBeCloseTo(0.65, 2)
  expect(original[1].rf).toBeCloseTo(0.25, 2)
  expect(original[2].rf).toBeCloseTo(0.70, 2)
  const target = page.locator('[data-spot-id] circle.tlc-spot-hit').first()
  const box = (await target.boundingBox())!
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x, y - 12, { steps: 5 })
  await page.waitForTimeout(160)
  const preview = await spots(page)
  expect(preview[0].rf).toBeGreaterThan(original[0].rf + 0.02)
  await page.keyboard.press('Delete')
  await page.waitForTimeout(180)
  const deleted = await spots(page)
  expect(deleted).toEqual(original.slice(1))
  await page.mouse.up()
  await page.waitForTimeout(250)
  const released = await spots(page)
  expect(released).toEqual(original.slice(1))
  const saved = info.outputPath('delete-released.mold')
  await saveMold(page, app, saved, /^另存为/)
  const before = (await readMold(file)).graphics
  const after = (await readMold(saved)).graphics
  const [first, second] = before.plates[0].lanes
  expect(after.plates[0].lanes).toEqual([{ ...first, spots: first.spots.slice(1) }, second])
  expect(after.equipment).toEqual(before.equipment)
  const stored = after.plates[0].lanes.flatMap((lane: { spots: unknown[] }) => lane.spots)
  expect(stored).toHaveLength(2)
  expect(stored.map((spot: { id: string }) => spot.id)).toEqual(original.slice(1).map((spot) => spot.id))
  expect(stored[0].rf).toBeCloseTo(original[1].rf, 4)
  expect(stored[1].rf).toBeCloseTo(original[2].rf, 4)
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(220)
  const undo = await spots(page)
  expect(undo).toEqual(original)
  await page.keyboard.press('Control+y')
  await page.waitForTimeout(220)
  const redo = await spots(page)
  expect(redo).toEqual(original.slice(1))
  await writeFile(info.outputPath('delete-drag.json'), JSON.stringify({ original, preview, deleted, released, stored, undo, redo }, null, 2))
  expect(await equipment(page)).toEqual(originalEquipment)
  await page.mouse.click(canvas.x + 40, canvas.y + 40)
})

for (const size of ['small', 'large'] as const) {
  test(`T08.3 r2: right Rf clears the ${size} plate frame and stays in the exported view`, async ({}, info) => {
    test.setTimeout(240_000)
    const { page, app } = await launchApp()
    const { canvas } = await setupMixed(page, app, info, `${size}-source.mold`, size)
    const placed = await plateState(page)
    expect(placed.columns).toBe(2)
    expect(placed.height).toBeGreaterThan(placed.width)
    if (size === 'small') expect(placed.width).toBeCloseTo(1.6, 4)
    else expect(placed.width).toBeGreaterThan(5)
    const saved = info.outputPath(`${size}-saved.mold`)
    await saveMold(page, app, saved, /^另存为/)
    const src = await readMold(saved)
    await page.mouse.click(canvas.x + 40, canvas.y + 40)
    await page.waitForTimeout(160)
    const full = await exportSvg(page, app, info.outputPath(`${size}-full.svg`))
    expect(full).toContain('data-equipment-kind')
    expect(full).toContain('tlc-plate')
    expect((full.match(/class="tlc-spot"/g) ?? []).length).toBe(3)
    expect((full.match(/data-equipment-kind=/g) ?? []).length).toBe(2)
    expect(new Set([...full.matchAll(/data-bondid="([^"]+)"/g)].map((match) => match[1])).size).toBe(6)
    await exportPng(page, app, info.outputPath(`${size}-full.png`))
    await page.locator('[data-plate-id] rect.tlc-plate').click()
    const plate = await exportSvg(page, app, info.outputPath(`${size}-plate.svg`))
    expect(plate).not.toContain('data-equipment-kind')
    expect(plate).not.toContain('data-bondid')
    await exportPng(page, app, info.outputPath(`${size}-plate.png`))
    const rows = []
    for (const [name, raw] of [['preview', src.preview], ['full', full], ['plate', plate]] as const) {
      const result = await page.evaluate((text) => {
        const doc = new DOMParser().parseFromString(text, 'image/svg+xml')
        const frame = doc.querySelector('rect.tlc-plate')!
        const right = Number(frame.getAttribute('x')) + Number(frame.getAttribute('width'))
        const view = doc.documentElement.getAttribute('viewBox')!.split(/\s+/).map(Number)
        const labels = Array.from(doc.querySelectorAll('text.tlc-spot-rf'))
        const last = labels.find((label) => label.textContent === '0.70')!
        const spotX = Math.max(...Array.from(doc.querySelectorAll('circle.tlc-spot'), (spot) => Number(spot.getAttribute('cx'))))
        const host = document.createElement('div')
        host.style.cssText = 'position:absolute;top:-1200px;visibility:hidden;'
        const shadow = host.attachShadow({ mode: 'closed' })
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
        shadow.appendChild(svg)
        document.body.appendChild(host)
        try {
          const probe = document.createElementNS('http://www.w3.org/2000/svg', 'text')
          for (const key of ['x', 'y', 'font-size', 'text-anchor', 'font-family', 'font-weight', 'textLength', 'lengthAdjust']) if (last.hasAttribute(key)) probe.setAttribute(key, last.getAttribute(key)!)
          probe.textContent = last.textContent
          svg.appendChild(probe)
          const box = probe.getBBox()
          return { labels: labels.map((label) => label.textContent), spotX, right, start: box.x, end: box.x + box.width, limit: view[0] + view[2], gap: Math.max(box.x - right, right - box.x - box.width) }
        } finally {
          host.remove()
        }
      }, raw)
      if (size === 'small') {
        const pairs = await page.evaluate(xml => {
          const doc = new DOMParser().parseFromString(xml, 'image/svg+xml')
          const dots = Array.from(doc.querySelectorAll('circle.tlc-spot'))
          const labels = Array.from(doc.querySelectorAll('text.tlc-spot-rf'))
          const ys = dots.map(dot => Number(dot.getAttribute('cy')))
          const base = Number(doc.querySelector('.tlc-plate-baseline')!.getAttribute('y1'))
          return { ys, base, labelY: labels.map(label => Number(label.getAttribute('y'))) }
        }, raw)
        expect(pairs.labelY[0]).toBeGreaterThan(pairs.ys[0] + 4)
        expect(pairs.labelY[0]).toBeLessThan(pairs.ys[1] - 4)
        expect(pairs.labelY[1]).toBeGreaterThan(pairs.base + 7)
      }
      rows.push({ name, ...result })
      expect(result.labels).toEqual(['0.65', '0.25', '0.70'])
      expect(result.gap).toBeGreaterThan(0.75)
      expect(result.end).toBeLessThan(result.limit)
      expect(result.end).toBeLessThan(result.right)
      expect((result.start + result.end) / 2).toBeCloseTo(result.spotX, 0)
    }
    await writeFile(info.outputPath(`${size}-edges.json`), JSON.stringify(rows, null, 2))
    await page.mouse.click(canvas.x + 40, canvas.y + 40)
  })
}
