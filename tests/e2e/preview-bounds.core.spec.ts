import { readFile } from 'node:fs/promises'
import { strFromU8, unzipSync } from 'fflate'
import { expect, test, type Page } from '@playwright/test'
import { closeApps, launchApp } from './helpers'
import { exportSvg, saveMold } from './helpers/documentStyle'

test.afterEach(closeApps)

async function measure(page: Page, svg: string) {
  return page.evaluate(source => {
    const doc = new DOMParser().parseFromString(source, 'image/svg+xml')
    const root = doc.documentElement
    const dimension = (name: string) => Number(root.getAttribute(name))
    return {
      width: dimension('width'),
      height: dimension('height'),
      scrollbars: doc.querySelectorAll('rect[fill="#b2bbc3"][stroke="#b2bbc3"]').length,
      bonds: doc.querySelectorAll('[data-testid="bond"]').length,
    }
  }, svg)
}

for (const molecule of ['Cc1ccc(CCCC)cc1', 'CC[N+](C)(C)CC']) {
  test(`F-045 图稿移出临时视口时预览保持原尺寸 · ${molecule}`, async ({}, info) => {
    const { app, page } = await launchApp()
    const frame = app && await app.browserWindow(page)
    const snapshot = async (width: number, height: number) => {
      if (frame) await frame.evaluate((win, size) => win.setContentSize(size.width, size.height), { width, height })
      else await page.setViewportSize({ width, height })
      await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([width, height])
      // The Electron window can finish resizing before the canvas ResizeObserver.
      await expect.poll(() => page.evaluate(() => {
        const { sz, clientArea } = window.ketcher!.editor.render
        return sz.x === clientArea.clientWidth && sz.y === clientArea.clientHeight
      })).toBe(true)
      await page.evaluate(smiles => window.ketcher!.setMolecule(smiles), molecule)
      const extents = await page.evaluate(() => {
        const editor = window.ketcher!.editor
        const atoms = [...editor.struct().atoms.values()]
        return (['x', 'y'] as const).map(axis =>
          Math.max(...atoms.map(a => a.pp[axis] * editor.render.options.microModeScale)))
      })
      if (width > 2000) expect(extents[0]).toBeGreaterThan(800)
      if (height > 2000) expect(extents[1]).toBeGreaterThan(800)
      const svg = await exportSvg(page, app, info.outputPath(`${width}-${height}.svg`))
      const result = await measure(page, svg)
      expect(result.scrollbars).toBe(0)
      expect(result.bonds).toBeGreaterThan(0)
      return result
    }
    const normal = await snapshot(1280, 800)
    expect(normal.width).toBeGreaterThan(40)
    expect(normal.width).toBeLessThan(300)
    for (const [width, height] of [[2200, 900], [1280, 2400], [2200, 2400]]) {
      const result = await snapshot(width, height)
      expect(result.width).toBeCloseTo(normal.width, 1)
      expect(result.height).toBeCloseTo(normal.height, 1)
      expect(result.bonds).toBe(normal.bonds)
    }
    const target = info.outputPath('large-window.mold')
    await saveMold(page, app, target)
    const zip = unzipSync(new Uint8Array(await readFile(target)))
    const saved = await measure(page, strFromU8(zip['previews/preview.svg']))
    expect(saved.width).toBeCloseTo(normal.width, 1)
    expect(saved.height).toBeCloseTo(normal.height, 1)
    expect(saved.scrollbars).toBe(0)
  })
}

test('F-045 保留用户手绘的长水平线', async ({}, info) => {
  const { app, page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const box = (await canvas.boundingBox())!
  await page.locator('.left-tool-panel').getByTestId('mold-shape-line').click()
  await page.mouse.move(box.x + 100, box.y + 140)
  await page.mouse.down()
  await page.mouse.move(box.x + 850, box.y + 140, { steps: 8 })
  await page.mouse.up()
  await page.keyboard.press('Escape')
  await page.evaluate(() => window.ketcher!.editor.selection(null))
  expect(await page.evaluate(() => window.ketcher!.editor.struct().simpleObjects.size)).toBe(1)
  const svg = await exportSvg(page, app, info.outputPath('horizontal.svg'))
  const result = await measure(page, svg)
  expect(result.scrollbars).toBe(0)
  expect(result.width).toBeGreaterThan(400)
  expect(result.bonds).toBeGreaterThan(0)
  const lineWidth = await page.evaluate(source => {
    const doc = new DOMParser().parseFromString(source, 'image/svg+xml')
    const root = document.importNode(doc.documentElement, true)
    document.body.append(root)
    try {
      return Math.max(0, ...[...root.querySelectorAll('path, line')].map(element => {
        const bounds = (element as SVGGraphicsElement).getBBox()
        return bounds.height < 1 ? bounds.width : 0
      }))
    } finally {
      root.remove()
    }
  }, svg)
  expect(lineWidth).toBeGreaterThan(400)
})
