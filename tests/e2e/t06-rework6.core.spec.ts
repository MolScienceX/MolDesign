import { expect, test, type Page } from '@playwright/test'
import { closeApps, launchApp } from './helpers'

test.afterEach(closeApps)

const atoms = [
  ['C', 0, 0], ['C', 1, 0], ['C', 1.5, 0.866], ['C', 1, 1.732],
  ['C', 0, 1.732], ['C', -0.5, 0.866], ['F', 2.5, 0.866], ['Cl', -1.5, 0.866], ['O', -0.5, -0.866],
] as const

function fixture(mode: 'junction' | 'shared'): string {
  const bonds: { type: number; atoms: number[]; stereo?: number }[] = [
    { type: 1, atoms: [0, 1], stereo: 1 }, { type: 1, atoms: [2, 1], stereo: 1 },
    { type: 1, atoms: [2, 3] }, { type: 1, atoms: [3, 4] }, { type: 1, atoms: [4, 5] },
    { type: 1, atoms: [5, 0], ...(mode === 'junction' ? { stereo: 1 } : {}) },
    { type: 1, atoms: [2, 6] }, { type: 1, atoms: [5, 7] }, { type: 1, atoms: [0, 8] },
  ]
  return JSON.stringify({
    root: { nodes: [{ $ref: 'mol0' }] },
    mol0: { type: 'molecule', atoms: atoms.map(([label, x, y]) => ({ label, location: [x, y, 0] })), bonds },
  })
}

async function load(page: Page, value: string): Promise<void> {
  await page.evaluate((s) => window.ketcher!.setMolecule(s), value)
  await page.waitForTimeout(300)
  await page.evaluate(() => window.ketcher!.editor.selection(null))
}

async function mark(page: Page, atomId: number): Promise<void> {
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
  await page.waitForTimeout(300)
}

async function shape(page: Page) {
  return page.evaluate(() => {
    const editor = window.ketcher!.editor
    const struct = editor.struct()
    const [id, bond] = [...struct.bonds.entries()].find(([, value]) => value.stereo !== 0)!
    const path = editor.render.ctab.bonds.get(id)!.visel.paths.map((item) => item.node)
      .find((node): node is SVGPathElement => node instanceof SVGPathElement && node.getAttribute('data-testid') === 'bond')!
    const d = path.getAttribute('d') ?? ''
    const numbers = (d.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number)
    const matrix = path.getScreenCTM()!
    const area = Math.abs(numbers.reduce((sum, x, index) => {
      if (index % 2 !== 0) return sum
      const next = (index + 2) % numbers.length
      return sum + x * numbers[next + 1]! - numbers[index + 1]! * numbers[next]!
    }, 0)) / 2
    return {
      d,
      count: (d.match(/M[^M]*/gi) ?? []).length,
      points: numbers.length / 2,
      area,
      screenScale: Math.hypot(matrix.a, matrix.b),
      charges: [struct.atoms.get(bond.begin)?.charge ?? 0, struct.atoms.get(bond.end)?.charge ?? 0],
      subpaths: (d.match(/M[^M]*/gi) ?? []).map((part) => (part.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number)),
    }
  })
}

test('T06 rework6: joined bold stereo keeps four-point and shared-base silhouettes', async () => {
  test.setTimeout(120_000)
  const { page } = await launchApp()
  for (const mode of ['junction', 'shared'] as const) {
    await load(page, fixture(mode))
    const before = await shape(page)
    await mark(page, mode === 'junction' ? 0 : 1)
    const after = await shape(page)
    expect(after.count).toBe(before.count)
    expect(Math.abs(after.area - before.area) / before.area).toBeLessThan(0.05)
    for (let index = 0; index < before.subpaths.length; index += 1) {
      expect(after.subpaths[index]!.length).toBe(before.subpaths[index]!.length)
      for (let point = 0; point < before.subpaths[index]!.length; point += 1) {
        expect(Math.abs(after.subpaths[index]![point]! - before.subpaths[index]![point]!)).toBeLessThan(0.7)
      }
    }
    expect(after.charges[mode === 'junction' ? 0 : 1]).toBe(1)
  }
})


const hashFixture = JSON.stringify({
  root: { nodes: [{ $ref: 'mol0' }] },
  mol0: {
    type: 'molecule',
    atoms: [
      { label: 'C', location: [0, 0, 0] }, { label: 'C', location: [0.8, 0.6, 0] },
      { label: 'F', location: [-1, 0, 0] }, { label: 'Cl', location: [0, -1, 0] },
      { label: 'C', location: [1.78, 0.38, 0] },
    ],
    bonds: [
      { type: 1, atoms: [0, 1], stereo: 6 }, { type: 1, atoms: [0, 2] },
      { type: 1, atoms: [0, 3] }, { type: 1, atoms: [1, 4] },
    ],
  },
})

for (const sample of [
  { name: '默认' }, { name: '1 pt', spacing: '1' }, { name: '3.6 pt', spacing: '3.6', count: 6 },
  { name: '3.7 pt', spacing: '3.7', count: 5 }, { name: '4 pt', spacing: '4', count: 5 },
  { name: '3.7 pt 加长键', spacing: '3.7', length: '30.5' },
]) {
  test(`虚楔 ${sample.name} 加电后保留原生短划两端的位置`, async () => {
    const { page } = await launchApp()
    await load(page, hashFixture)
    if (sample.spacing) {
      await page.getByRole('button', { name: '≡ 菜单' }).click()
      await page.locator('.menu-primary').getByRole('button', { name: /^工具/ }).click()
      await page.locator('.menu-command-list').getByRole('button', { name: /^设置/ }).click()
      const dialog = page.getByRole('dialog', { name: '样式设计' })
      await dialog.getByRole('spinbutton', { name: '虚楔间距', exact: true }).fill(sample.spacing)
      if (sample.length) await dialog.getByRole('spinbutton', { name: '键长', exact: true }).fill(sample.length)
      await dialog.getByRole('button', { name: '应用', exact: true }).click()
      await expect(dialog).toHaveCount(0)
    }
    const before = await shape(page)
    expect(before.charges).toEqual([0, 0])
    expect(before.count).toBeGreaterThan(1)
    if (sample.count) expect(before.count).toBe(sample.count)
    await mark(page, 1)
    const after = await shape(page)
    expect(after.charges).toEqual([0, 1])
    expect(after.count).toBe(before.count)
    for (const [index, segment] of before.subpaths.entries()) {
      expect(segment).toHaveLength(4)
      const actual = after.subpaths[index]!
      expect(actual).toHaveLength(4)
      for (const coordinate of [0, 2]) {
        const displacement = Math.hypot(actual[coordinate]! - segment[coordinate]!, actual[coordinate + 1]! - segment[coordinate + 1]!)
        expect(displacement * before.screenScale).toBeLessThan(0.7)
      }
    }
  })
}
