import { expect, test, type Page } from '@playwright/test'
import { closeApps, launchApp } from './helpers'

test.afterEach(closeApps)

const START = JSON.stringify({
  root: { nodes: [{ $ref: 'mol0' }] },
  mol0: {
    type: 'molecule',
    atoms: [
      { label: 'C', location: [0, 0, 0] },
      { label: 'C', location: [0.8, 0.6, 0] },
      { label: 'F', location: [-1, 0, 0] },
      { label: 'Cl', location: [0, -1, 0] },
      { label: 'C', location: [1.78, 0.38, 0] },
    ],
    bonds: [
      { type: 1, atoms: [0, 1], stereo: 1 },
      { type: 1, atoms: [0, 2] },
      { type: 1, atoms: [0, 3] },
      { type: 1, atoms: [1, 4] },
    ],
  },
})

async function load(page: Page, stereo: number): Promise<void> {
  const value = JSON.parse(START) as { mol0: { bonds: { stereo?: number }[] } }
  value.mol0.bonds[0]!.stereo = stereo
  await page.evaluate((s) => window.ketcher!.setMolecule(s), JSON.stringify(value))
  await page.waitForTimeout(250)
  await page.evaluate(() => window.ketcher!.editor.selection(null))
}

async function markPlus(page: Page, atomId: number): Promise<void> {
  await page.getByTestId('mold-charge-plus').click()
  const point = await page.evaluate((id) => {
    const editor = window.ketcher!.editor
    const render = editor.render
    const box = render.clientArea.getBoundingClientRect()
    const atom = editor.struct().atoms.get(id)!
    return {
      x: box.left + (atom.pp.x * render.options.microModeScale - render.viewBox.minX) * render.options.zoom,
      y: box.top + (atom.pp.y * render.options.microModeScale - render.viewBox.minY) * render.options.zoom,
    }
  }, atomId)
  await page.mouse.click(point.x, point.y)
  await page.mouse.move(260, 210)
  await page.evaluate(() => window.ketcher!.editor.selection(null))
  await page.waitForTimeout(250)
}

async function shape(page: Page) {
  return page.evaluate(() => {
    const editor = window.ketcher!.editor
    const render = editor.render
    const struct = editor.struct()
    const [id, bond] = [...struct.bonds.entries()].find(([, value]) => value.stereo !== 0)!
    const path = render.ctab.bonds.get(id)!.visel.paths.map((item) => item.node)
      .find((node): node is SVGPathElement => node instanceof SVGPathElement && node.getAttribute('data-testid') === 'bond')!
    const d = path.getAttribute('d') ?? ''
    const numbers = (d.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number)
    const subpaths = d.match(/M[^M]*/gi) ?? []
    const centers = subpaths.map((subpath) => {
      const values = (subpath.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number)
      return (values[0] + values[2]) / 2
    })
    const area = numbers.length >= 6
      ? Math.abs(
        numbers[0] * numbers[3] - numbers[2] * numbers[1] +
        numbers[2] * numbers[5] - numbers[4] * numbers[3] +
        numbers[4] * numbers[1] - numbers[0] * numbers[5],
      ) / 2
      : 0
    return {
      d,
      area,
      apex: numbers[0],
      base: numbers.length >= 6 ? (numbers[2] + numbers[4]) / 2 : 0,
      count: subpaths.length,
      centers,
      charges: [struct.atoms.get(bond.begin)?.charge ?? 0, struct.atoms.get(bond.end)?.charge ?? 0],
    }
  })
}

test('T06 rework5: both stereo endpoints keep the original wedge after marking', async () => {
  test.setTimeout(120_000)
  const { page } = await launchApp()
  for (const stereo of [1, 6]) {
    await load(page, stereo)
    const before = await shape(page)
    await markPlus(page, 1)
    const endMarked = await shape(page)
    await markPlus(page, 0)
    const bothMarked = await shape(page)
    expect(endMarked.charges).toEqual([0, 1])
    expect(bothMarked.charges).toEqual([1, 1])
    for (const state of [endMarked, bothMarked]) {
      if (stereo === 1) {
        expect(Math.abs(state.apex - before.apex)).toBeLessThan(0.7)
        expect(Math.abs(state.base - before.base)).toBeLessThan(0.7)
        expect(Math.abs(state.area - before.area) / before.area).toBeLessThan(0.05)
      } else {
        expect(state.count).toBe(before.count)
        expect(state.centers.at(-1)).toBeCloseTo(before.centers.at(-1)!, 0)
      }
    }
  }
})
