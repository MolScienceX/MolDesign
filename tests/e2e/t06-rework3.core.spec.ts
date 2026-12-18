import { expect, test, type Page } from '@playwright/test'
import path from 'node:path'
import { closeApps, isBrowser, launchApp } from './helpers'
import { exportSvg, openFile, saveMold } from './helpers/documentStyle'

test.afterEach(closeApps)

async function load(page: Page, molecule: string): Promise<void> {
  await page.evaluate((value) => window.ketcher!.setMolecule(value), molecule)
  await page.waitForTimeout(300)
  await page.evaluate(() => window.ketcher!.editor.selection(null))
}

async function markCharge(page: Page, id: number, parent: string, child: string): Promise<void> {
  await page.getByTestId(`mold-${parent}`).click({ delay: 550 })
  await page.getByTestId(`mold-${child}`).click()
  const point = await page.evaluate((atomId) => {
    const editor = window.ketcher!.editor
    const render = editor.render
    const box = render.clientArea.getBoundingClientRect()
    const atom = editor.struct().atoms.get(atomId)!
    return {
      x: box.left + (atom.pp.x * render.options.microModeScale - render.viewBox.minX) * render.options.zoom,
      y: box.top + (atom.pp.y * render.options.microModeScale - render.viewBox.minY) * render.options.zoom,
    }
  }, id)
  await page.mouse.click(point.x, point.y)
  await page.mouse.move(390, 280)
  await page.evaluate(() => window.ketcher!.editor.selection(null))
  await page.waitForTimeout(250)
}

async function wedgeShape(page: Page, id: number) {
  return page.evaluate((atomId) => {
    const editor = window.ketcher!.editor
    const render = editor.render
    const atom = editor.struct().atoms.get(atomId)!
    const bond = [...editor.struct().bonds.entries()].find(([, value]) => value.begin === atomId || value.end === atomId)!
    const path = render.ctab.bonds.get(bond[0])!.visel.paths
      .map((item) => item.node)
      .find((node): node is SVGPathElement => node instanceof SVGPathElement &&
        getComputedStyle(node).fill === 'rgb(0, 0, 0)' && getComputedStyle(node).stroke === 'rgb(0, 0, 0)')!
    const matrix = path.getScreenCTM()!
    const boxes = render.clientArea.getBoundingClientRect()
    const center = {
      x: boxes.left + (atom.pp.x * render.options.microModeScale - render.viewBox.minX) * render.options.zoom,
      y: boxes.top + (atom.pp.y * render.options.microModeScale - render.viewBox.minY) * render.options.zoom,
    }
    const d = path.getAttribute('d') ?? ''
    const numbers = (d.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number)
    const point = (x: number, y: number) => {
      const screen = new DOMPoint(x, y).matrixTransform(matrix)
      return { x: screen.x, y: screen.y }
    }
    if (d.trim().endsWith('Z')) {
      const points = Array.from({ length: numbers.length / 2 }, (_, index) => point(numbers[index * 2], numbers[index * 2 + 1]))
      const area = Math.abs(points.reduce((sum, item, index) => {
        const next = points[(index + 1) % points.length]
        return sum + item.x * next.y - next.x * item.y
      }, 0)) / 2
      return { kind: 'solid' as const, points: points.length, area, apexDistance: Math.hypot(points[0].x - center.x, points[0].y - center.y) }
    }
    const subpaths = d.match(/M[^M]*/g) ?? []
    const first = (subpaths[0]?.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number)
    const firstStart = point(first[0], first[1])
    const firstEnd = point(first[2], first[3])
    return {
      kind: 'hash' as const,
      dashes: subpaths.length,
      firstMidDistance: Math.hypot((firstStart.x + firstEnd.x) / 2 - center.x, (firstStart.y + firstEnd.y) / 2 - center.y),
    }
  }, id)
}

async function look(page: Page, id: number) {
  return page.evaluate((atomId) => {
    const editor = window.ketcher!.editor
    const render = editor.render
    const atom = editor.struct().atoms.get(atomId)!
    const labels = render.ctab.atoms.get(atomId)!.visel.paths
      .map((path) => path.node)
      .filter((node): node is SVGElement => node instanceof SVGElement && node.localName === 'text')
      .map((node) => {
        const box = node.getBoundingClientRect()
        return { text: node.textContent, opacity: getComputedStyle(node).opacity, width: box.width, height: box.height }
      })
    const stereo = [...editor.struct().bonds.values()].find((bond) => bond.begin === atomId || bond.end === atomId)?.stereo ?? 0
    return {
      charge: atom.charge ?? 0,
      radical: atom.radical ?? 0,
      stereo,
      visibleC: labels.some((label) => label.text?.trim() === 'C' && label.opacity !== '0' && label.width > 0 && label.height > 0),
      labels,
    }
  }, id)
}

test('T06 rework3: circled charge keeps an implicitly drawn stereocenter skeletal', async ({}, testInfo) => {
  test.skip(isBrowser(), '桌面原生保存/导出目标路径')
  test.setTimeout(240_000)
  const cases = [
    { molecule: 'C[C@H](F)Cl', stereo: 6, parent: 'charge-minus', child: 'charge-minus-circle', charge: -1, stem: 'hash-circle' },
    { molecule: 'C[C@@H](F)Cl', stereo: 1, parent: 'charge-plus', child: 'charge-plus-circle', charge: 1, stem: 'solid-circle' },
    { molecule: 'C[C@@H](F)Cl', stereo: 1, parent: 'radical', child: 'radical-dot', charge: 0, stem: 'solid-radical' },
  ] as const
  for (const item of cases) {
    const { page, app } = await launchApp()
    await load(page, item.molecule)
    const pre = await look(page, 1)
    expect(pre.visibleC).toBe(false)
    const beforeShape = await wedgeShape(page, 1)
    await markCharge(page, 1, item.parent, item.child)
    const marked = await look(page, 1)
    expect(marked).toMatchObject({ charge: item.charge, stereo: item.stereo, visibleC: false })
    if (item.stem === 'solid-radical') expect(marked.radical).toBe(2)
    const afterShape = await wedgeShape(page, 1)
    if (afterShape.kind === 'solid') {
      expect(beforeShape.kind).toBe('solid')
      if (beforeShape.kind !== 'solid') throw new Error('缺少实楔对照')
      expect(afterShape.apexDistance).toBeLessThan(0.7)
      expect(Math.abs(afterShape.area - beforeShape.area) / beforeShape.area).toBeLessThan(0.02)
    } else {
      expect(afterShape.dashes).toBe(4)
      expect(afterShape.firstMidDistance).toBeLessThan(0.7)
    }
    await page.screenshot({ path: testInfo.outputPath(`stereo-${item.stem}-after.png`) })
    const svg = testInfo.outputPath(`stereo-${item.stem}-after.svg`)
    await exportSvg(page, app, svg)
    const native = testInfo.outputPath(`stereo-${item.stem}-after.mold`)
    await saveMold(page, app, native)
    await openFile(page, app, native)
    expect(await look(page, 1)).toMatchObject({ charge: item.charge, stereo: item.stereo, visibleC: false })
    await closeApps()
  }
})
