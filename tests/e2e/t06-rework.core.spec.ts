import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { strFromU8, unzipSync } from 'fflate'
import { closeApps, isBrowser, launchApp, selectEnglishForNextLaunch } from './helpers'
import { exportSvg, openFile, saveMold } from './helpers/documentStyle'

test.afterEach(closeApps)

async function load(page: Page, molecule: string): Promise<void> {
  await page.evaluate((value) => window.ketcher!.setMolecule(value), molecule)
  await page.waitForTimeout(300)
  await page.evaluate(() => window.ketcher!.editor.selection(null))
}

async function atomPoint(page: Page, id: number) {
  return page.evaluate((atomId) => {
    const editor = window.ketcher!.editor
    const render = editor.render
    const rect = render.clientArea.getBoundingClientRect()
    const atom = editor.struct().atoms.get(atomId)!
    return {
      x: rect.left + (atom.pp.x * render.options.microModeScale - render.viewBox.minX) * render.options.zoom,
      y: rect.top + (atom.pp.y * render.options.microModeScale - render.viewBox.minY) * render.options.zoom,
    }
  }, id)
}

async function applyMark(page: Page, id: number, parent: string, child?: string): Promise<void> {
  if (child) {
    await page.getByTestId(`mold-${parent}`).click({ delay: 550 })
    await page.getByTestId(`mold-${child}`).click()
  } else await page.getByTestId(`mold-${parent}`).click()
  const point = await atomPoint(page, id)
  await page.mouse.click(point.x, point.y)
  await page.mouse.move(390, 290)
  await page.evaluate(() => window.ketcher!.editor.selection(null))
  await page.waitForTimeout(250)
}

async function inspect(page: Page, id: number) {
  return page.evaluate((atomId) => {
    const editor = window.ketcher!.editor
    const render = editor.render
    const entry = render.ctab.atoms.get(atomId)!
    const nodes = entry.visel.paths.map((p) => p.node).filter((node): node is SVGElement => node instanceof SVGElement)
    const svg = nodes[0]?.ownerSVGElement
    const box = (element: Element) => {
      const rect = element.getBoundingClientRect()
      return { x: rect.x, y: rect.y, w: rect.width, h: rect.height, cx: rect.left + rect.width / 2, cy: rect.top + rect.height / 2 }
    }
    const labels = nodes.filter((node) => node.localName === 'text').map((node) => ({ text: node.textContent, opacity: getComputedStyle(node).opacity, ...box(node) }))
    const marks = [...document.querySelectorAll<SVGGraphicsElement>('.mold-atom-mark')].map((element) => {
      const hiddenAncestors: string[] = []
      for (let parent: Element | null = element; parent; parent = parent.parentElement) {
        const style = getComputedStyle(parent)
        if (style.visibility === 'hidden' || style.display === 'none' || style.opacity === '0') hiddenAncestors.push(parent.tagName)
      }
      return { key: element.dataset.markKey, ownerCanvas: element.ownerSVGElement === svg, hidden: hiddenAncestors, ...box(element) }
    })
    return { labels, marks }
  }, id)
}

async function bondEndpointDistances(page: Page, id: number) {
  return page.evaluate((atomId) => {
    const editor = window.ketcher!.editor
    const render = editor.render
    const atom = editor.struct().atoms.get(atomId)!
    const rect = render.clientArea.getBoundingClientRect()
    const x = rect.left + (atom.pp.x * render.options.microModeScale - render.viewBox.minX) * render.options.zoom
    const y = rect.top + (atom.pp.y * render.options.microModeScale - render.viewBox.minY) * render.options.zoom
    const visible = (element: Element) => {
      for (let parent: Element | null = element; parent; parent = parent.parentElement) {
        const style = getComputedStyle(parent)
        if (style.visibility === 'hidden' || style.display === 'none' || style.opacity === '0') return false
      }
      return true
    }
    const distances: number[] = []
    for (const [bondId, bond] of editor.struct().bonds.entries()) {
      if (bond.begin !== atomId && bond.end !== atomId) continue
      for (const path of render.ctab.bonds.get(bondId)!.visel.paths) {
        const node = path.node
        if (!(node instanceof SVGGeometryElement) || !visible(node) || node.getAttribute('data-testid') !== 'bond' || getComputedStyle(node).stroke === 'none' || getComputedStyle(node).opacity === '0' || getComputedStyle(node).stroke !== 'rgb(0, 0, 0)') continue
        const matrix = node.getScreenCTM()
        if (!matrix) continue
        const start = node.getPointAtLength(0).matrixTransform(matrix)
        const end = node.getPointAtLength(node.getTotalLength()).matrixTransform(matrix)
        distances.push(Math.min(Math.hypot(x - start.x, y - start.y), Math.hypot(x - end.x, y - end.y)))
      }
    }
    return distances
  }, id)
}

async function savedAtomLabels(file: string): Promise<Record<string, { chargeCircle?: boolean; lonePair?: boolean }>> {
  const files = unzipSync(new Uint8Array(await readFile(file)))
  const styling = JSON.parse(strFromU8(files['styling.json'])) as {
    colorOverrides: Array<{ atomLabels?: Record<string, { chargeCircle?: boolean; lonePair?: boolean }> }>
  }
  return styling.colorOverrides[0].atomLabels ?? {}
}

async function savedAtom(file: string, index: number): Promise<{ charge?: number; radical?: number }> {
  const files = unzipSync(new Uint8Array(await readFile(file)))
  const ket = JSON.parse(strFromU8(files['content.ket'])) as { mol0: { atoms: Array<{ charge?: number; radical?: number }> } }
  return ket.mol0.atoms[index]
}

async function atomState(page: Page, id: number): Promise<{ charge: number; radical: number }> {
  return page.evaluate((atomId) => {
    const atom = window.ketcher!.editor.struct().atoms.get(atomId)!
    return { charge: atom.charge ?? 0, radical: atom.radical ?? 0 }
  }, id)
}

test('T06 rework: marks live on the molecule canvas and follow the atom', async () => {
  test.skip(isBrowser(), '桌面原生文件路径')
  test.setTimeout(120_000)
  const { page, app } = await launchApp()
  await load(page, 'CCCC')
  await applyMark(page, 1, 'charge-plus', 'charge-plus-circle')
  const circled = await inspect(page, 1)
  const circle = circled.marks.find((mark) => mark.key === 'charge:1')
  const sign = circled.labels.find((label) => label.text === '+')
  expect(circle).toMatchObject({ ownerCanvas: true, hidden: [] })
  expect(circle!.w).toBeGreaterThan(0)
  expect(sign).toBeTruthy()
  expect(Math.hypot(circle!.cx - sign!.cx, circle!.cy - sign!.cy)).toBeLessThan(circle!.w / 2)
  expect(circled.labels.find((label) => label.text === 'C')?.opacity).toBe('0')
  await page.screenshot({ path: test.info().outputPath('circle-live.png') })

  await applyMark(page, 1, 'radical', 'lone-pair')
  const both = await inspect(page, 1)
  await page.screenshot({ path: test.info().outputPath('circle-lone-live.png') })
  expect(both.marks.filter((mark) => mark.key?.startsWith('lone:1'))).toHaveLength(2)
  expect(both.marks.filter((mark) => mark.key?.startsWith('lone:1')).every((mark) => mark.w > 0 && mark.h > 0)).toBe(true)
  expect(new Set(both.marks.filter((mark) => mark.key?.startsWith('lone:1')).map((mark) => mark.cx)).size).toBe(2)
  const before = both.marks.find((mark) => mark.key === 'lone:1:0')!.cx
  const point = await atomPoint(page, 1)
  await page.mouse.move(point.x, point.y)
  await page.mouse.down()
  await page.mouse.move(point.x + 60, point.y + 15, { steps: 6 })
  await page.mouse.up()
  await page.waitForTimeout(250)
  const moved = await inspect(page, 1)
  expect(moved.marks.find((mark) => mark.key === 'lone:1:0')?.cx).not.toBe(before)

  const target = path.join(test.info().outputPath(), 'circled-and-lone.svg')
  await exportSvg(page, app, target)
  const raw = await readFile(target, 'utf8')
  const rendered = await page.evaluate((svg) => {
    const host = document.createElement('div')
    host.style.cssText = 'position:fixed;left:0;top:0;background:white'
    const root = document.importNode(new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement, true)
    host.append(root)
    document.body.append(host)
    try {
      const sign = [...root.querySelectorAll('text')].find((node) => node.textContent === '+')!
      const circle = root.querySelector('.mold-charge-circle')! as SVGGraphicsElement
      const signBox = sign.getBoundingClientRect()
      const circleBox = circle.getBoundingClientRect()
      return {
        distance: Math.hypot(signBox.left + signBox.width / 2 - (circleBox.left + circleBox.width / 2), signBox.top + signBox.height / 2 - (circleBox.top + circleBox.height / 2)),
        radius: circleBox.width / 2,
        circles: root.querySelectorAll('.mold-charge-circle').length,
        lonePairs: root.querySelectorAll('.mold-lone-pair').length,
      }
    } finally {
      host.remove()
    }
  }, raw)
  expect(rendered.circles).toBe(1)
  expect(rendered.lonePairs).toBe(2)
  expect(rendered.distance).toBeLessThan(rendered.radius)
  await saveMold(page, app, test.info().outputPath('circled-and-lone.mold'))
})

test('T06 rework: switching charge display preserves a lone pair and its history', async () => {
  test.skip(isBrowser(), '桌面原生文件路径')
  test.setTimeout(120_000)
  const { page, app } = await launchApp()
  await load(page, 'CCCC')
  await applyMark(page, 1, 'charge-plus', 'charge-plus-plain')
  await applyMark(page, 1, 'radical', 'lone-pair')
  expect((await inspect(page, 1)).marks.filter((mark) => mark.key?.startsWith('lone:1'))).toHaveLength(2)
  await applyMark(page, 1, 'charge-plus', 'charge-plus-circle')
  expect((await inspect(page, 1)).marks).toHaveLength(3)
  const first = test.info().outputPath('ordinary-with-lone.mold')
  await saveMold(page, app, first)
  expect((await savedAtomLabels(first))['1']).toMatchObject({ lonePair: true })
  const second = test.info().outputPath('circle-after-lone.mold')
  await saveMold(page, app, second, /^另存为/)
  expect((await savedAtomLabels(second))['1']).toMatchObject({ chargeCircle: true, lonePair: true })

  await page.keyboard.press('Control+z')
  await page.waitForTimeout(250)
  expect((await inspect(page, 1)).marks).toHaveLength(2)
  await page.keyboard.press('Control+y')
  await page.waitForTimeout(250)
  expect((await inspect(page, 1)).marks).toHaveLength(3)

  await applyMark(page, 1, 'charge-minus', 'charge-minus-plain')
  await applyMark(page, 1, 'charge-minus', 'charge-minus-circle')
  const negative = await inspect(page, 1)
  expect(negative.marks).toHaveLength(3)
  const negativeFile = test.info().outputPath('negative-circle-lone.mold')
  await saveMold(page, app, negativeFile, /^另存为/)
  expect((await savedAtomLabels(negativeFile))['1']).toMatchObject({ chargeCircle: true, lonePair: true })
})

test('T06 rework: same-sign charge display keeps an independently added radical', async () => {
  test.skip(isBrowser(), '桌面原生文件路径')
  test.setTimeout(120_000)
  const { page, app } = await launchApp()
  await load(page, 'CCCC')
  await applyMark(page, 1, 'charge-plus', 'charge-plus-plain')
  await applyMark(page, 1, 'radical', 'radical-dot')
  await applyMark(page, 1, 'radical', 'lone-pair')
  expect(await atomState(page, 1)).toMatchObject({ charge: 1, radical: 2 })
  const before = test.info().outputPath('radical-before.mold')
  await saveMold(page, app, before)
  await applyMark(page, 1, 'charge-plus', 'charge-plus-circle')
  expect(await atomState(page, 1)).toMatchObject({ charge: 1, radical: 2 })
  expect((await inspect(page, 1)).marks).toHaveLength(3)
  const after = test.info().outputPath('radical-after.mold')
  await saveMold(page, app, after, /^另存为/)
  expect(await savedAtom(before, 1)).toMatchObject({ charge: 1, radical: 2 })
  expect(await savedAtom(after, 1)).toMatchObject({ charge: 1, radical: 2 })
  expect((await savedAtomLabels(after))['1']).toMatchObject({ chargeCircle: true, lonePair: true })

  await page.keyboard.press('Control+z')
  await page.waitForTimeout(220)
  expect(await atomState(page, 1)).toMatchObject({ charge: 1, radical: 2 })
  await page.keyboard.press('Control+y')
  await page.waitForTimeout(220)
  expect(await atomState(page, 1)).toMatchObject({ charge: 1, radical: 2 })
  await openFile(page, app, after)
  expect(await atomState(page, 1)).toMatchObject({ charge: 1, radical: 2 })
  // 正自由基离子主动改设普通负电仍清除自由基，保留既有语义。
  await applyMark(page, 1, 'charge-minus', 'charge-minus-plain')
  expect(await atomState(page, 1)).toMatchObject({ charge: -1, radical: 0 })

  await load(page, 'CCCC')
  await applyMark(page, 1, 'charge-minus', 'charge-minus-plain')
  await applyMark(page, 1, 'radical', 'radical-dot')
  await applyMark(page, 1, 'radical', 'lone-pair')
  await applyMark(page, 1, 'charge-minus', 'charge-minus-circle')
  expect(await atomState(page, 1)).toMatchObject({ charge: -1, radical: 2 })
  expect((await inspect(page, 1)).marks).toHaveLength(3)
  const negative = test.info().outputPath('negative-radical-after.mold')
  await saveMold(page, app, negative, /^另存为/)
  expect(await savedAtom(negative, 1)).toMatchObject({ charge: -1, radical: 2 })
})

test('T06 rework: isotope carbon stays visible and skeletal bonds reach the charged corner', async () => {
  test.skip(isBrowser(), '桌面原生文件路径')
  test.setTimeout(120_000)
  const { page, app } = await launchApp()
  await load(page, '[13CH3]C')
  const before = await inspect(page, 0)
  expect(before.labels.some((label) => label.text === 'C' && label.opacity === '1')).toBe(true)
  await applyMark(page, 0, 'charge-plus')
  const after = await inspect(page, 0)
  expect(after.labels.some((label) => label.text === 'C' && label.opacity === '1')).toBe(true)
  await page.screenshot({ path: test.info().outputPath('isotope-carbon.png') })
  await saveMold(page, app, test.info().outputPath('isotope-carbon.mold'))

  await load(page, 'CCCC')
  await applyMark(page, 1, 'charge-plus', 'charge-plus-plain')
  expect((await bondEndpointDistances(page, 1)).every((distance) => distance < 0.6)).toBe(true)
  await page.screenshot({ path: test.info().outputPath('bond-corner.png') })
  const exportPath = test.info().outputPath('bond-corner.svg')
  await exportSvg(page, app, exportPath)
  const exported = await page.evaluate(async (svg) => {
    const host = document.createElement('div')
    host.style.cssText = 'position:fixed;left:0;top:0'
    const root = document.importNode(new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement, true)
    host.append(root)
    document.body.append(host)
    try {
      const atom = root.querySelector('[data-atom-id="1"]')!
      const atomBox = atom.getBoundingClientRect()
      const x = atomBox.left + atomBox.width / 2
      const y = atomBox.top + atomBox.height / 2
      const distances: number[] = []
      for (const bond of root.querySelectorAll('[data-bondid]')) {
        const from = Number(bond.getAttribute('data-fromatomid'))
        const to = Number(bond.getAttribute('data-toatomid'))
        if (from !== 1 && to !== 1) continue
        if (!(bond instanceof SVGPathElement) || bond.getAttribute('data-testid') !== 'bond' || getComputedStyle(bond).stroke !== 'rgb(0, 0, 0)') continue
        const matrix = bond.getScreenCTM()
        if (!matrix) continue
        const start = bond.getPointAtLength(0).matrixTransform(matrix)
        const end = bond.getPointAtLength(bond.getTotalLength()).matrixTransform(matrix)
        distances.push(Math.min(Math.hypot(x - start.x, y - start.y), Math.hypot(x - end.x, y - end.y)))
      }
      return distances
    } finally {
      host.remove()
    }
  }, await readFile(exportPath, 'utf8'))
  expect(exported.length).toBeGreaterThan(0)
  expect(exported.every((distance) => distance < 0.6)).toBe(true)
  const saved = test.info().outputPath('bond-corner.mold')
  await saveMold(page, app, saved, /^另存为/)
  await openFile(page, app, saved)
  expect((await bondEndpointDistances(page, 1)).every((distance) => distance < 0.6)).toBe(true)
})

test('T06 rework: charged double and triple bonds keep their separate parallel strokes', async () => {
  test.setTimeout(120_000)
  const { page } = await launchApp()
  for (const [molecule, strokeCount] of [['CC=CC', 2], ['CC#CC', 3]] as const) {
    await load(page, molecule)
    await applyMark(page, 1, 'charge-plus', 'charge-plus-plain')
    const paths = await page.evaluate(() => {
      const editor = window.ketcher!.editor
      return [...editor.render.ctab.bonds.entries()].flatMap(([id, bond]) => bond.visel.paths
        .map((path) => path.node as SVGElement)
        .filter((node) => node.getAttribute('data-testid') === 'bond' && !(node.getAttribute('d') ?? '').includes('C'))
        .map((node) => ({ id, d: node.getAttribute('d') ?? '' })))
    })
    const multi = paths.find((path) => path.id === 1)!
    const subpaths = multi.d.match(/M[^M]*/g) ?? []
    expect(subpaths).toHaveLength(strokeCount)
    for (const subpath of subpaths) {
      const numbers = (subpath.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number)
      expect(numbers.length).toBeGreaterThanOrEqual(4)
      const points = Array.from({ length: numbers.length / 2 }, (_, index) => [numbers[index * 2], numbers[index * 2 + 1]])
      for (let index = 2; index < points.length; index += 1) {
        const cross = (points[1][0] - points[0][0]) * (points[index][1] - points[0][1]) -
          (points[1][1] - points[0][1]) * (points[index][0] - points[0][0])
        expect(Math.abs(cross)).toBeLessThan(0.05)
      }
    }
  }
})

test('T06 rework: a lone pair alone adds dots without redrawing skeleton bonds', async () => {
  test.skip(isBrowser(), '桌面多文档键形对照')
  test.setTimeout(180_000)
  for (const molecule of ['CCCC', 'CC=CC', 'CC#CC']) {
    const { page } = await launchApp()
    const bondPaths = () => page.evaluate(() => {
      const editor = window.ketcher!.editor
      return [...editor.render.ctab.bonds.entries()].map(([id, bond]) => ({ id, paths: bond.visel.paths.map((path) => (path.node as SVGElement).getAttribute('d')).filter((d) => d && !d.includes('C')) }))
    })
    await load(page, molecule)
    const before = await bondPaths()
    await applyMark(page, 1, 'radical', 'lone-pair')
    const after = await bondPaths()
    expect(after).toEqual(before)
    expect((await inspect(page, 1)).labels.some((label) => label.text === 'C')).toBe(false)
    expect((await inspect(page, 1)).marks.filter((mark) => mark.key?.startsWith('lone:1'))).toHaveLength(2)
    await closeApps()
  }
})

test('T06 rework: bracket menu has three choices and the English options label', async () => {
  test.setTimeout(120_000)
  const { page, app } = await launchApp()
  await page.getByTestId('mold-bracket-square').click({ delay: 550 })
  // 展开的选项从 起只显示图标，名称在无障碍标签上。
  const items = page.locator('.tool-children-popover:visible [role="menuitem"]')
  // 长按后菜单要过一会儿才展开，先等它出现再读。
  await expect(items).toHaveCount(3)
  const choices = await items.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label') ?? ''))
  expect(choices).toHaveLength(3)
  expect(choices.join(' ')).toContain('方括号')
  await page.getByTestId('mold-bracket-square-choice').click()
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const box = await canvas.boundingBox()
  await page.mouse.move(box!.x + 260, box!.y + 180)
  await page.mouse.down()
  await page.mouse.move(box!.x + 350, box!.y + 280, { steps: 5 })
  await page.mouse.up()
  await expect(page.locator('.bracket-path')).toHaveCount(2)

  await selectEnglishForNextLaunch(page)
  if (app) {
    await closeApps()
    const en = await launchApp()
    const button = en.page.getByTestId('mold-bracket-square')
    await expect(button).toHaveAttribute('title', /Hold.*options/)
    await expect(button).toHaveAttribute('aria-description', /Hold.*options/)
    await expect(button).not.toHaveAttribute('title', /选项/)
  }
})
