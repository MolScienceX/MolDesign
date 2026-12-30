import { copyFile, readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { unzipSync, strFromU8 } from 'fflate'
import { closeApps, launchApp, continueFromSavedCopy } from './helpers'
import { openFile, saveMold, exportSvg } from './helpers/documentStyle'

test.afterEach(closeApps)

const graph = (page: Page) => page.evaluate(() => {
  const struct = window.ketcher!.editor.struct()
  const atoms = [...struct.atoms.entries()].map(([id, atom]) => ({ id, label: atom.label, x: atom.pp.x, y: atom.pp.y }))
  const bonds = [...struct.bonds.values()].map((bond) => ({ begin: bond.begin, end: bond.end, type: bond.type }))
  const adjacency = new Map<number, number[]>()
  for (const bond of bonds) {
    adjacency.set(bond.begin, [...(adjacency.get(bond.begin) ?? []), bond.end])
    adjacency.set(bond.end, [...(adjacency.get(bond.end) ?? []), bond.begin])
  }
  const seen = new Set<number>()
  const components: number[][] = []
  for (const atom of atoms) {
    if (seen.has(atom.id)) continue
    const stack = [atom.id]
    const component: number[] = []
    seen.add(atom.id)
    while (stack.length) {
      const id = stack.pop()!
      component.push(id)
      for (const next of adjacency.get(id) ?? []) {
        if (seen.has(next)) continue
        seen.add(next)
        stack.push(next)
      }
    }
    components.push(component.sort((a, b) => a - b))
  }
  return {
    atoms,
    bonds,
    components,
    kinds: components.map((component) => component.length).sort((a, b) => a - b),
    coords: Object.fromEntries(atoms.map((atom) => [atom.id, [Number(atom.x.toFixed(3)), Number(atom.y.toFixed(3))]])),
  }
})

const openImport = async (page: Page) => {
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: /^文件/ }).click()
  await page.locator('.menu-command-list [data-command-id="file.import"]').click()
  const dialog = page.getByRole('dialog', { name: '转化结构' })
  await expect(dialog).toBeVisible()
  return dialog
}

const runImport = async (page: Page, text: string, format: 'SMILES' | 'InChI') => {
  const dialog = await openImport(page)
  await dialog.getByLabel('输入格式').selectOption(format)
  await dialog.getByLabel('结构文本').fill(text)
  await dialog.getByRole('button', { name: '导入', exact: true }).click()
  await expect(page.getByTestId('import-placement-preview')).toBeVisible()
}

const selectLabelChar = (page: Page, index: number) => page.evaluate((charIndex) => {
  const editor = document.querySelector<HTMLElement>('.atom-label-editor [contenteditable="true"]')!
  const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT)
  let node = walker.nextNode()
  let seen = 0
  while (node) {
    const text = node.textContent ?? ''
    if (charIndex < seen + text.length) {
      const range = document.createRange()
      range.setStart(node, charIndex - seen)
      range.setEnd(node, charIndex - seen + 1)
      const selection = window.getSelection()!
      selection.removeAllRanges()
      selection.addRange(range)
      return
    }
    seen += text.length
    node = walker.nextNode()
  }
}, index)

const atomPoint = (page: Page, id: number) => page.evaluate((atomId) => {
  const atom = window.ketcher!.editor.struct().atoms.get(atomId)!
  const render = window.ketcher!.editor.render
  const rect = render.clientArea.getBoundingClientRect()
  return {
    x: rect.left + (atom.pp.x * render.options.microModeScale - render.viewBox.minX) * render.options.zoom,
    y: rect.top + (atom.pp.y * render.options.microModeScale - render.viewBox.minY) * render.options.zoom,
  }
}, id)

const bondPoint = (page: Page, id: number) => page.evaluate((bondId) => {
  const struct = window.ketcher!.editor.struct()
  const bond = struct.bonds.get(bondId)!
  const begin = struct.atoms.get(bond.begin)!.pp
  const end = struct.atoms.get(bond.end)!.pp
  const render = window.ketcher!.editor.render
  const rect = render.clientArea.getBoundingClientRect()
  const x = (begin.x + end.x) / 2
  const y = (begin.y + end.y) / 2
  return {
    x: rect.left + (x * render.options.microModeScale - render.viewBox.minX) * render.options.zoom,
    y: rect.top + (y * render.options.microModeScale - render.viewBox.minY) * render.options.zoom,
  }
}, id)

const importAndDrop = async (page: Page, text: string, format: 'SMILES' | 'InChI', point: { x: number; y: number }) => {
  await runImport(page, text, format)
  await page.mouse.move(point.x, point.y)
  await page.waitForTimeout(200)
  await page.mouse.click(point.x, point.y)
  await page.waitForTimeout(400)
}

interface ServiceGate { hits: number; release?: () => void }

const holdService = async (page: Page, api: 'convert' | 'aromatize') => {
  await page.evaluate((name) => {
    const service = window.ketcher!.structService as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>
    const original = service[name]
    const gate: ServiceGate = { hits: 0 }
    ;(window as unknown as { __t05Gate?: ServiceGate }).__t05Gate = gate
    service[name] = async function (this: unknown, ...args: unknown[]) {
      gate.hits += 1
      if (gate.hits === 1) await new Promise<void>((resolve) => { gate.release = resolve })
      return original.apply(this, args)
    }
  }, api)
}

const waitHeld = async (page: Page) => {
  await expect.poll(() => page.evaluate(() => typeof (window as unknown as { __t05Gate?: ServiceGate }).__t05Gate?.release)).toBe('function')
}

const releaseHeld = async (page: Page) => {
  await page.evaluate(() => (window as unknown as { __t05Gate?: ServiceGate }).__t05Gate?.release?.())
  await page.waitForTimeout(850)
}

const modelAt = (page: Page, clientX: number, clientY: number) => page.evaluate(({ x, y }) => {
  const render = window.ketcher!.editor.render
  const rect = render.clientArea.getBoundingClientRect()
  return {
    x: ((x - rect.left) / render.options.zoom + render.viewBox.minX) / render.options.microModeScale,
    y: ((y - rect.top) / render.options.zoom + render.viewBox.minY) / render.options.microModeScale,
  }
}, { x: clientX, y: clientY })

/** 读取 `.mold` 内 content.ket 的环/链形状，用于确认保存没有写入临时投影。 */
const moldShape = async (file: string) => {
  const files = unzipSync(new Uint8Array(await readFile(file)))
  const key = Object.keys(files).find((name) => name.endsWith('.ket'))!
  const ket = JSON.parse(strFromU8(files[key])) as Record<string, unknown>
  const mol = Object.values(ket).find((value) => value && Array.isArray((value as { atoms?: unknown[] }).atoms)) as { atoms: Array<{ location?: number[] }> }
  const points = mol.atoms.map((atom) => atom.location ?? [0, 0])
  const [x, y] = points[0]
  const scale = Math.hypot(points[1][0] - x, points[1][1] - y) || 1
  return points.map((point) => [Number(((point[0] - x) / scale).toFixed(3)), Number(((point[1] - y) / scale).toFixed(3))])
}

const moldComponents = async (file: string) => {
  const files = unzipSync(new Uint8Array(await readFile(file)))
  const key = Object.keys(files).find((name) => name.endsWith('.ket'))!
  const ket = JSON.parse(strFromU8(files[key])) as Record<string, unknown>
  return Object.values(ket).filter((value) => value && Array.isArray((value as { atoms?: unknown[] }).atoms)).map((value) => {
    const mol = value as { atoms: Array<{ label: string }>; bonds?: Array<{ atoms: number[]; type: number }> }
    return { labels: mol.atoms.map((atom) => atom.label), bonds: mol.bonds ?? [] }
  })
}

const textAt = async (page: Page, x: number, y: number, value: string, alignment: string) => {
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  await page.locator('.bottom-view-bar').getByTestId('mold-text').click()
  await canvas.click({ position: { x, y } })
  const edit = page.getByTestId('inline-text-editor')
  await edit.fill(value)
  await edit.press('Control+a')
  await page.getByTestId('text-format-toolbar').getByRole('button', { name: alignment, exact: true }).click()
  await edit.press('Enter')
  await page.waitForTimeout(250)
}

const paragraphs = (page: Page) => page.evaluate(() => [...window.ketcher!.editor.struct().texts.values()].map((text) => {
  const body = JSON.parse(text.content)
  return {
    x: text.position.x,
    y: text.position.y,
    rows: body.root.children.map((paragraph: { alignment?: string; format?: string; children: Array<{ text?: string }> }) => ({
      alignment: paragraph.alignment ?? paragraph.format ?? 'left',
      text: paragraph.children.map((run) => run.text ?? '').join(''),
    })),
  }
}))

test('乙醇 SMILES 只放置一次：预览不动原稿，落点空白保持独立分子并回到选择工具', async ({}, info) => {
  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  const saved = info.outputPath('import-base.mold')
  await saveMold(page, app, saved)
  const before = await graph(page)
  expect(before.kinds).toEqual([6])
  const title = await page.title()
  const history = await page.evaluate(() => window.ketcher!.editor.historyPtr)

  await runImport(page, 'CCO', 'SMILES')
  await expect(page.getByTestId('import-placement-preview')).toContainText('点击画布放置')
  expect((await graph(page)).atoms).toHaveLength(6)
  expect(await page.title()).toBe(title)
  expect(await page.evaluate(() => window.ketcher!.editor.historyPtr)).toBe(history)

  await page.mouse.move(900, 300)
  await page.mouse.click(900, 300)
  await page.waitForTimeout(400)
  const placed = await graph(page)
  expect(placed.kinds).toEqual([3, 6])
  expect(placed.bonds).toHaveLength(8)
  await expect(page.locator('.left-tool-panel').getByTestId('mold-select-rectangle')).toHaveClass(/tool-active/)
  // 下一次点击只选择，不再放置第二份。
  await page.mouse.click(920, 320)
  await page.waitForTimeout(200)
  expect((await graph(page)).atoms).toHaveLength(9)

  await page.keyboard.press('Control+z')
  await page.waitForTimeout(300)
  expect(await graph(page)).toMatchObject({ kinds: [6] })
  await page.keyboard.press('Control+y')
  await page.waitForTimeout(300)
  expect((await graph(page)).kinds).toEqual([3, 6])

  const again = info.outputPath('import-placed.mold'), reopened = info.outputPath('import-placed-reopened.mold')
  await saveMold(page, app, again, /^另存为/)
  await copyFile(again, reopened)
  await openFile(page, app, reopened)
  await page.waitForTimeout(400)
  expect((await graph(page)).kinds).toEqual([3, 6])
})

test('InChI 落在苯原子上、SMILES 落在苯键上仍保持两个独立分子与原有键级', async ({}, info) => {
  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  const base = await graph(page)
  const baseTypes = base.bonds.map((bond) => bond.type)
  const baseTitle = await page.title()
  await saveMold(page, app, info.outputPath('import-target-base.mold'))

  await importAndDrop(page, 'InChI=1S/C2H6O/c1-2-3/h3H,2H2,1H3', 'InChI', await atomPoint(page, 0))
  const onAtom = await graph(page)
  expect(onAtom.kinds).toEqual([3, 6])
  expect(onAtom.bonds.slice(0, 6).map((bond) => bond.type)).toEqual(baseTypes)
  expect(onAtom.bonds.slice(6).every((bond) => !(bond.begin < 6 && bond.end >= 6))).toBe(true)
  expect(await page.title()).toContain('*')

  await page.keyboard.press('Control+z')
  await page.waitForTimeout(300)
  await importAndDrop(page, 'CCO', 'SMILES', await bondPoint(page, 0))
  const onBond = await graph(page)
  expect(onBond.kinds).toEqual([3, 6])
  expect(onBond.bonds.slice(0, 6).map((bond) => bond.type)).toEqual(baseTypes)
  expect(onBond.bonds.slice(6).every((bond) => !(bond.begin < 6 && bond.end >= 6))).toBe(true)
})

test('SMILES 落原子及 InChI 落键或空白均独立放置，原环端点和键级不变', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  const base = await graph(page)
  const ethanol = 'InChI=1S/C2H6O/c1-2-3/h3H,2H2,1H3'
  for (const target of ['atom', 'bond', 'blank']) {
    const point = target === 'atom' ? await atomPoint(page, 0) : target === 'bond' ? await bondPoint(page, 0) : { x: 900, y: 300 }
    await importAndDrop(page, target === 'atom' ? 'CCO' : ethanol, target === 'atom' ? 'SMILES' : 'InChI', point)
    const placed = await graph(page)
    expect(placed.kinds).toEqual([3, 6])
    expect(placed.bonds).toHaveLength(8)
    expect(placed.bonds.slice(0, 6)).toEqual(base.bonds)
    await expect(page.locator('.left-tool-panel').getByTestId('mold-select-rectangle')).toHaveClass(/tool-active/)
    await page.keyboard.press('Control+z')
    await expect.poll(async () => (await graph(page)).kinds).toEqual([6])
  }
})

test('转化结构预览按 Esc 取消，无效输入不改图稿', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  const before = await graph(page)
  const title = await page.title()
  await runImport(page, 'CCO', 'SMILES')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('import-placement-preview')).toHaveCount(0)
  expect((await graph(page)).atoms).toHaveLength(6)
  expect(await page.title()).toBe(title)

  const dialog = await openImport(page)
  await dialog.getByLabel('结构文本').fill('not-a-structure')
  await dialog.getByRole('button', { name: '导入', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('无法按 SMILES 解析')
  expect((await graph(page)).atoms).toHaveLength(6)
  expect(await page.title()).toBe(title)
  void before
})

const coords = (page: Page) => page.evaluate(() => Object.fromEntries([...window.ketcher!.editor.struct().atoms.entries()].map(([id, atom]) => [id, [Number(atom.pp.x.toFixed(3)), Number(atom.pp.y.toFixed(3))]])))
const bondPairs = (page: Page) => page.evaluate(() => [...window.ketcher!.editor.struct().bonds.values()].map((bond) => [bond.begin, bond.end, bond.type]))
const expectCoordsClose = (actual: Record<string, number[]>, expected: Record<string, number[]>, tolerance = 0.05) => {
  expect(Object.keys(actual).sort()).toEqual(Object.keys(expected).sort())
  for (const id of Object.keys(expected)) {
    expect(Math.abs(actual[id][0] - expected[id][0]), `原子 ${id} x`).toBeLessThanOrEqual(tolerance)
    expect(Math.abs(actual[id][1] - expected[id][1]), `原子 ${id} y`).toBeLessThanOrEqual(tolerance)
  }
}

/** 另存重开时引擎会按标准键长重排；比较相对投影形状而不是绝对坐标。 */
const relativeShape = (page: Page) => page.evaluate(() => {
  const atoms = [...window.ketcher!.editor.struct().atoms.entries()]
  const origin = atoms[0][1].pp
  const scaleAtom = atoms[1][1].pp
  const scale = Math.hypot(scaleAtom.x - origin.x, scaleAtom.y - origin.y) || 1
  return Object.fromEntries(atoms.map(([id, atom]) => [id, [
    Number(((atom.pp.x - origin.x) / scale).toFixed(3)),
    Number(((atom.pp.y - origin.y) / scale).toFixed(3)),
  ]]))
})

test('结构透视：滑条与数字输入同值、一次撤销回整次前、横纵背景分子不动', async ({}, info) => {
  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCOc1ccccc1.CC'))
  const before = await coords(page)
  const bonds = await bondPairs(page)
  const backgroundBefore = await page.evaluate(() => [...window.ketcher!.editor.struct().atoms.entries()].filter(([id]) => id >= 9).map(([id, atom]) => [id, atom.pp.x, atom.pp.y]))
  await page.evaluate(() => window.ketcher!.editor.selection({ atoms: [0, 1, 2, 3, 4, 5, 6, 7, 8] }))
  await page.getByRole('button', { name: '结构透视', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '结构透视' })
  const slider = dialog.getByRole('slider', { name: 'X轴倾斜' })
  await slider.fill('25')
  await dialog.getByRole('slider', { name: 'Y轴倾斜' }).fill('-15')
  const sliderCoords = await coords(page)
  await dialog.getByRole('button', { name: '重置', exact: true }).click()
  await dialog.getByLabel('X轴角度').fill('25')
  await dialog.getByLabel('Y轴角度').fill('-15')
  expect(await coords(page)).toEqual(sliderCoords)
  await dialog.getByLabel('X轴角度').fill('100')
  await expect(dialog.getByLabel('X轴角度')).toHaveValue('89')
  await dialog.getByLabel('X轴角度').fill('25')
  await dialog.getByLabel('Y轴角度').fill('-15')
  await dialog.getByRole('button', { name: '完成', exact: true }).click()
  await page.waitForTimeout(300)
  const projected = await coords(page)
  expect(await bondPairs(page)).toEqual(bonds)
  const backgroundAfter = await page.evaluate(() => [...window.ketcher!.editor.struct().atoms.entries()].filter(([id]) => id >= 9).map(([id, atom]) => [id, atom.pp.x, atom.pp.y]))
  expect(backgroundAfter).toEqual(backgroundBefore)

  await page.keyboard.press('Control+z')
  await page.waitForTimeout(400)
  expect(await coords(page)).toEqual(before)
  await page.keyboard.press('Control+y')
  await page.waitForTimeout(400)
  expect(await coords(page)).toEqual(projected)

  const saved = info.outputPath('perspective.mold'), reopened = info.outputPath('perspective-reopened.mold')
  await saveMold(page, app, saved)
  await copyFile(saved, reopened)
  const shape = await relativeShape(page)
  await openFile(page, app, reopened)
  await page.waitForTimeout(400)
  const reopenedShape = await relativeShape(page)
  for (const id of Object.keys(shape)) {
    expect(Math.abs(reopenedShape[id][0] - shape[id][0]), `原子 ${id} 相对 x`).toBeLessThanOrEqual(0.02)
    expect(Math.abs(reopenedShape[id][1] - shape[id][1]), `原子 ${id} 相对 y`).toBeLessThanOrEqual(0.02)
  }
  expect(await bondPairs(page)).toEqual(bonds)
})

test('结构透视连续调整后一次撤销回初始，重做回最终', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCOc1ccccc1.CC'))
  const before = await coords(page)
  await page.evaluate(() => window.ketcher!.editor.selection({ atoms: [0, 1, 2, 3, 4, 5, 6, 7, 8] }))
  await page.getByRole('button', { name: '结构透视', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '结构透视' })
  for (const [x, y] of [[10, -5], [20, 5], [30, -10], [40, 10], [50, -15]]) {
    await dialog.getByLabel('X轴角度').fill(String(x))
    await dialog.getByLabel('Y轴角度').fill(String(y))
  }
  await dialog.getByRole('button', { name: '完成', exact: true }).click()
  await page.waitForTimeout(300)
  const final = await coords(page)
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(400)
  expect(await coords(page)).toEqual(before)
  await page.keyboard.press('Control+y')
  await page.waitForTimeout(400)
  expect(await coords(page)).toEqual(final)
})

test('画布放大后结构透视仍按模型坐标投影并可一次撤销', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCOc1ccccc1.CC'))
  const before = await coords(page)
  await page.evaluate(() => { window.ketcher!.editor.zoom(2) })
  await page.evaluate(() => window.ketcher!.editor.selection({ atoms: [0, 1, 2, 3, 4, 5, 6, 7, 8] }))
  await page.getByRole('button', { name: '结构透视', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '结构透视' })
  await dialog.getByLabel('X轴角度').fill('15')
  await dialog.getByLabel('Y轴角度').fill('-10')
  await dialog.getByRole('button', { name: '完成', exact: true }).click()
  await page.waitForTimeout(300)
  expect(await coords(page)).not.toEqual(before)
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(400)
  expect(await coords(page)).toEqual(before)
})

test('芳香化遇普通链和引擎失败分别提示，不改结构、历史和保存点', async ({}, info) => {
  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await saveMold(page, app, info.outputPath('chain.mold'))
  const before = await graph(page)
  const title = await page.title()
  const history = await page.evaluate(() => window.ketcher!.editor.historyPtr)
  await page.getByTestId('mold-aromatize').click()
  await expect(page.getByText('图稿中没有可切换芳香性的环。')).toBeVisible({ timeout: 4000 })
  await page.evaluate(() => {
    const engine = (window.ketcher as unknown as { _indigo: { aromatize: () => Promise<unknown> } })._indigo
    engine.aromatize = async () => { throw new Error('indigo test failure') }
  })
  await page.getByTestId('mold-aromatize').click()
  await expect(page.getByText('无法切换芳香性，已保留原结构。')).toBeVisible()
  expect(await graph(page)).toEqual(before)
  expect(await page.title()).toBe(title)
  expect(await page.evaluate(() => window.ketcher!.editor.historyPtr)).toBe(history)
})

const aromatize = async (page: Page) => {
  await page.getByTestId('mold-aromatize').click()
  await page.waitForTimeout(700)
}

test('同一入口按整图环态切换：混合态一次芳香化，再一次全部去芳香化', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1.C1=CC=CC=C1.CC'))
  const initial = await page.evaluate(() => [...window.ketcher!.editor.struct().bonds.values()].map((bond) => bond.type))
  expect(initial.slice(0, 6).every((type) => type === 4)).toBe(true)
  expect(initial.slice(6, 12).some((type) => type !== 4)).toBe(true)
  await page.evaluate(() => window.ketcher!.editor.selection({ atoms: [12] }))
  await aromatize(page)
  const aromatic = await page.evaluate(() => [...window.ketcher!.editor.struct().bonds.values()].map((bond) => bond.type))
  expect(aromatic.slice(0, 12).every((type) => type === 4)).toBe(true)
  expect(aromatic[12]).toBe(1)
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(400)
  expect(await page.evaluate(() => [...window.ketcher!.editor.struct().bonds.values()].map((bond) => bond.type))).toEqual(initial)
  await page.keyboard.press('Control+y')
  await page.waitForTimeout(400)
  expect(await page.evaluate(() => [...window.ketcher!.editor.struct().bonds.values()].map((bond) => bond.type))).toEqual(aromatic)

  await aromatize(page)
  const kekule = await page.evaluate(() => [...window.ketcher!.editor.struct().bonds.values()].map((bond) => bond.type))
  expect(kekule.slice(0, 12).every((type) => type !== 4)).toBe(true)
  expect(kekule.slice(0, 12).filter((type) => type === 2)).toHaveLength(6)
  expect(kekule[12]).toBe(1)
})

test('芳香化无选区与后台图稿隔离，保存重开后按文件实际环态切换', async ({}, info) => {
  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1.C1=CC=CC=C1.CC'))
  await page.evaluate(() => window.ketcher!.editor.selection(null))
  await aromatize(page)
  const allAromatic = await page.evaluate(() => [...window.ketcher!.editor.struct().bonds.values()].map((bond) => bond.type))
  expect(allAromatic.slice(0, 12).every((type) => type === 4)).toBe(true)

  const saved = info.outputPath('aromatize.mold'), reopened = info.outputPath('aromatize-reopened.mold')
  await saveMold(page, app, saved)
  await copyFile(saved, reopened)
  await openFile(page, app, reopened)
  await page.waitForTimeout(400)
  expect(await page.evaluate(() => [...window.ketcher!.editor.struct().bonds.values()].map((bond) => bond.type))).toEqual(allAromatic)
  await aromatize(page)
  expect(await page.evaluate(() => [...window.ketcher!.editor.struct().bonds.values()].map((bond) => bond.type))).not.toEqual(allAromatic)

  await page.getByTestId('new-document-tab').click()
  await page.waitForTimeout(400)
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  await aromatize(page)
  await page.getByRole('tab').filter({ hasText: 'aromatize-reopened' }).locator('.document-tab-name').click()
  await page.waitForTimeout(400)
  expect(await page.evaluate(() => [...window.ketcher!.editor.struct().bonds.values()].map((bond) => bond.type))).not.toEqual(allAromatic)
})

test('转化结构解析期间切到图 B，迟到的预览不能写入任一图稿', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  await runImport(page, 'CCO', 'SMILES').catch(() => undefined)
  // 预览可能已出现；立刻切标签，App 的 tabId 守卫应清掉待放置状态。
  await page.getByTestId('new-document-tab').click()
  await page.waitForTimeout(500)
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  expect((await graph(page)).atoms).toHaveLength(6)
  await page.getByRole('tab').first().locator('.document-tab-name').click()
  await page.waitForTimeout(400)
  expect((await graph(page)).atoms).toHaveLength(6)
  await expect(page.getByTestId('import-placement-preview')).toHaveCount(0)
})

test('键盘逐键输入负角度，自建粗体上标样本投影后保留样式与连接', async ({}, info) => {  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CC'))
  const point = await atomPoint(page, 0)
  await page.mouse.dblclick(point.x, point.y)
  await expect(page.getByTestId('atom-label-input')).toBeVisible()
  const toolbar = page.locator('[data-variant="float"]')
  await selectLabelChar(page, 1)
  await toolbar.getByRole('button', { name: '加粗', exact: true }).click()
  await selectLabelChar(page, 2)
  await toolbar.getByRole('button', { name: '上标', exact: true }).click()
  await page.getByTestId('atom-label-apply').click()
  await page.waitForTimeout(400)
  const before = await coords(page)
  await page.evaluate(() => window.ketcher!.editor.selection({ atoms: [0, 1] }))
  await page.getByRole('button', { name: '结构透视', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '结构透视' })
  const xInput = dialog.getByLabel('X轴角度')
  const yInput = dialog.getByLabel('Y轴角度')
  await xInput.focus()
  await xInput.press('Control+a')
  await xInput.pressSequentially('25', { delay: 60 })
  await yInput.focus()
  await yInput.press('Control+a')
  await yInput.pressSequentially('-15', { delay: 60 })
  expect([await xInput.inputValue(), await yInput.inputValue()]).toEqual(['25', '-15'])
  expect(await dialog.getByRole('slider', { name: 'Y轴倾斜' }).inputValue()).toBe('-15')
  const typed = await coords(page)
  expect(Object.keys(typed).some((id) => typed[id][0] !== before[id][0] || typed[id][1] !== before[id][1])).toBe(true)
  await dialog.getByRole('button', { name: '完成', exact: true }).click()
  await page.waitForTimeout(300)
  const projected = await coords(page)
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(400)
  expect(await coords(page)).toEqual(before)
  await page.keyboard.press('Control+y')
  await page.waitForTimeout(400)
  expect(await coords(page)).toEqual(projected)

  const state = await page.evaluate(() => {
    const struct = window.ketcher!.editor.struct()
    const atom = window.ketcher!.editor.render.ctab.atoms.get(0)!
    const texts = atom.visel.paths.map((path: { node: Node }) => path.node as Element).filter((node) => node.localName === 'text')
    return {
      atoms: [...struct.atoms.values()].map((item) => item.label),
      bonds: [...struct.bonds.values()].map((bond) => [bond.begin, bond.end, bond.type]),
      texts: texts.map((node) => ({ text: node.textContent, weight: getComputedStyle(node).fontWeight })),
    }
  })
  expect(state.atoms).toEqual(['C', 'C'])
  expect(state.bonds).toEqual([[0, 1, 1]])
  expect(state.texts.map((item) => item.text)).toEqual(['C', 'H', '3'])
  expect(state.texts.find((item) => item.text === 'H')?.weight).toBe('700')

  const saved = info.outputPath('typed-angle.mold'), reopened = info.outputPath('typed-angle-reopened.mold')
  await saveMold(page, app, saved, /^另存为/)
  await copyFile(saved, reopened)
  await openFile(page, app, reopened)
  await page.waitForTimeout(400)
  const reloaded = await page.evaluate(() => {
    const atom = window.ketcher!.editor.render.ctab.atoms.get(0)!
    const texts = atom.visel.paths.map((path: { node: Node }) => path.node as Element).filter((node) => node.localName === 'text')
    return texts.map((node) => ({ text: node.textContent, weight: getComputedStyle(node).fontWeight }))
  })
  expect(reloaded.map((item) => item.text)).toEqual(['C', 'H', '3'])
  expect(reloaded.find((item) => item.text === 'H')?.weight).toBe('700')
})

test('透视预览中切到 B，关闭面板只恢复 A，B 文件仍是乙醇', async ({}, info) => {
  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCOc1ccccc1'))
  const aBefore = await graph(page)
  await saveMold(page, app, info.outputPath('A-before.mold'))
  await page.getByTestId('new-document-tab').click()
  await page.waitForTimeout(400)
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  const bBefore = await graph(page)
  await saveMold(page, app, info.outputPath('B-before.mold'))
  await page.getByRole('tab').first().locator('.document-tab-name').click()
  await page.waitForTimeout(400)

  await page.evaluate(() => window.ketcher!.editor.selection({ atoms: [0, 1, 2, 3, 4, 5, 6, 7, 8] }))
  await page.getByRole('button', { name: '结构透视', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '结构透视' })
  await dialog.getByLabel('X轴角度').fill('25')
  await dialog.getByLabel('Y轴角度').fill('-15')
  await page.getByRole('tab').nth(1).locator('.document-tab-name').click()
  await page.waitForTimeout(500)
  await expect(page.getByRole('dialog', { name: '结构透视' })).toHaveCount(0)
  expect(await graph(page)).toMatchObject({ atoms: bBefore.atoms, bonds: bBefore.bonds })

  const bSaved = info.outputPath('B-after.mold')
  await saveMold(page, app, bSaved, /^另存为/)
  const files = unzipSync(new Uint8Array(await readFile(bSaved)))
  const ket = JSON.parse(strFromU8(files['content.ket']))
  const bMol = Object.values(ket).find((value) => value && Array.isArray((value as { atoms?: unknown[] }).atoms)) as { atoms: Array<{ label: string }>; bonds: unknown[] }
  expect(bMol.atoms.map((atom) => atom.label)).toEqual(['C', 'C', 'O'])
  expect(bMol.bonds).toHaveLength(2)

  await page.getByRole('tab').first().locator('.document-tab-name').click()
  await page.waitForTimeout(400)
  expect((await graph(page)).coords).toEqual(aBefore.coords)
  await page.evaluate(() => window.ketcher!.editor.selection({ atoms: [0, 1, 2, 3, 4, 5, 6, 7, 8] }))
  await page.getByRole('button', { name: '结构透视', exact: true }).click()
  const again = page.getByRole('dialog', { name: '结构透视' })
  await again.getByLabel('X轴角度').fill('25')
  await again.getByLabel('Y轴角度').fill('-15')
  await again.getByRole('button', { name: '完成', exact: true }).click()
  await page.waitForTimeout(300)
  const projected = await coords(page)
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(400)
  expect(await coords(page)).toEqual(aBefore.coords)
  await page.keyboard.press('Control+y')
  await page.waitForTimeout(400)
  expect(await coords(page)).toEqual(projected)
})

test('转化取消后迟到的解析结果不复活预览；解析中切 B 也不写入', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  await page.getByTestId('new-document-tab').click()
  await page.waitForTimeout(400)
  await page.evaluate(() => window.ketcher!.setMolecule('CC'))
  await page.getByRole('tab').first().locator('.document-tab-name').click()
  await page.waitForTimeout(400)

  await holdService(page, 'convert')
  const dialog = await openImport(page)
  await dialog.getByLabel('结构文本').fill('CCO')
  await dialog.getByRole('button', { name: '导入', exact: true }).click()
  await waitHeld(page)
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await page.getByRole('tab').nth(1).locator('.document-tab-name').click()
  await page.waitForTimeout(300)
  await page.getByRole('tab').first().locator('.document-tab-name').click()
  await page.waitForTimeout(300)
  await releaseHeld(page)
  await expect(page.getByTestId('import-placement-preview')).toHaveCount(0)
  await page.mouse.click(900, 300)
  await page.waitForTimeout(300)
  expect((await graph(page)).atoms).toHaveLength(6)

  // 解析中直接切到 B，再放行；A、B 都不增加乙醇。
  await holdService(page, 'convert')
  const second = await openImport(page)
  await second.getByLabel('结构文本').fill('CCO')
  await second.getByRole('button', { name: '导入', exact: true }).click()
  await waitHeld(page)
  await page.getByRole('tab').nth(1).locator('.document-tab-name').click()
  await page.waitForTimeout(300)
  await releaseHeld(page)
  expect((await graph(page)).atoms).toHaveLength(2)
  await page.getByRole('tab').first().locator('.document-tab-name').click()
  await page.waitForTimeout(400)
  expect((await graph(page)).atoms).toHaveLength(6)
  await expect(page.getByTestId('import-placement-preview')).toHaveCount(0)

  // 正常可见预览时改选矩形工具，预览取消且下一击不放置。
  await runImport(page, 'CCO', 'SMILES')
  await page.locator('.left-tool-panel').getByTestId('mold-select-rectangle').click()
  await page.waitForTimeout(300)
  await expect(page.getByTestId('import-placement-preview')).toHaveCount(0)
  await page.mouse.click(880, 380)
  await page.waitForTimeout(300)
  expect((await graph(page)).atoms).toHaveLength(6)
})

test('芳香化请求返回时已切稿或 A→B→A 都丢弃过期结果', async ({}, info) => {
  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('C1=CC=CC=C1.CC'))
  await saveMold(page, app, info.outputPath('arom-A.mold'))
  await continueFromSavedCopy(page, info.outputPath('arom-A.mold'))
  // Web 上已保存的图稿是从下载的副本重开的，坐标以重开后的为准。桌面这一步不变。
  const aBefore = await graph(page)
  await page.getByTestId('new-document-tab').click()
  await page.waitForTimeout(400)
  await page.evaluate(() => window.ketcher!.setMolecule('C1=CC=CC=C1.O'))
  await saveMold(page, app, info.outputPath('arom-B.mold'))
  await continueFromSavedCopy(page, info.outputPath('arom-B.mold'))
  const bBefore = await graph(page)
  await page.getByRole('tab').first().locator('.document-tab-name').click()
  await page.waitForTimeout(400)

  await holdService(page, 'aromatize')
  await page.getByTestId('mold-aromatize').click()
  await waitHeld(page)
  await page.getByRole('tab').nth(1).locator('.document-tab-name').click()
  await page.waitForTimeout(300)
  await releaseHeld(page)
  expect(await graph(page)).toMatchObject({ atoms: bBefore.atoms, bonds: bBefore.bonds })
  expect(await page.title()).not.toContain('*')
  await page.getByRole('tab').first().locator('.document-tab-name').click()
  await page.waitForTimeout(300)
  expect(await graph(page)).toMatchObject({ atoms: aBefore.atoms, bonds: aBefore.bonds })
  expect(await page.title()).not.toContain('*')

  // A→B→A 后过期结果仍不能写回。
  await holdService(page, 'aromatize')
  await page.getByTestId('mold-aromatize').click()
  await waitHeld(page)
  await page.getByRole('tab').nth(1).locator('.document-tab-name').click()
  await page.waitForTimeout(200)
  await page.getByRole('tab').first().locator('.document-tab-name').click()
  await page.waitForTimeout(200)
  await releaseHeld(page)
  expect(await graph(page)).toMatchObject({ atoms: aBefore.atoms, bonds: aBefore.bonds })

  // 正常请求仍整体芳香化。
  await page.getByTestId('mold-aromatize').click()
  await page.waitForTimeout(900)
  const aromatic = await graph(page)
  expect(aromatic.bonds.slice(0, 6).every((bond) => bond.type === 4)).toBe(true)
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(400)
  expect(await graph(page)).toMatchObject({ atoms: aBefore.atoms, bonds: aBefore.bonds })
})

test('导入落点默认与放大视图都对准点击位置', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  const place = async (x: number, y: number) => {
    await runImport(page, 'CCO', 'SMILES')
    const target = await modelAt(page, x, y)
    await page.mouse.move(x, y)
    await page.mouse.click(x, y)
    await page.waitForTimeout(500)
    const center = await page.evaluate(() => {
      const atoms = [...window.ketcher!.editor.struct().atoms.entries()].filter(([id]) => id >= 6).map(([, atom]) => atom.pp)
      return [(Math.min(...atoms.map((point) => point.x)) + Math.max(...atoms.map((point) => point.x))) / 2, (Math.min(...atoms.map((point) => point.y)) + Math.max(...atoms.map((point) => point.y))) / 2]
    })
    expect(Math.hypot(center[0] - target.x, center[1] - target.y)).toBeLessThan(0.05)
  }
  await place(906, 300)
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(300)
  await page.evaluate(() => window.ketcher!.editor.zoom(2))
  await page.waitForTimeout(300)
  await place(900, 380)
})

test('透视预览不弄脏已保存稿，改工具先结束透视且新键不被取消覆盖', async ({}, info) => {
  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCOc1ccccc1'))
  await page.getByTestId('new-document-tab').click()
  await page.waitForTimeout(400)
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await page.getByRole('tab').first().locator('.document-tab-name').click()
  await page.waitForTimeout(400)
  await saveMold(page, app, info.outputPath('perspective-savepoint.mold'))
  await continueFromSavedCopy(page, info.outputPath('perspective-savepoint.mold'))
  // Web 上从副本重开的图稿排在另一个标签后面，按名称找标签，不按位置。
  const savedTab = page.getByRole('tab').filter({ hasText: 'perspective-savepoint.mold' })
  const otherTab = page.getByRole('tab').filter({ hasNotText: 'perspective-savepoint.mold' })
  const before = await graph(page)
  expect(await page.title()).not.toContain('*')
  await page.evaluate(() => window.ketcher!.editor.selection({ atoms: [0, 1, 2, 3, 4, 5, 6, 7, 8] }))
  await page.getByRole('button', { name: '结构透视', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '结构透视' })
  await dialog.getByLabel('X轴角度').fill('25')
  await dialog.getByLabel('Y轴角度').fill('-15')
  await otherTab.locator('.document-tab-name').click()
  await page.waitForTimeout(300)
  await savedTab.locator('.document-tab-name').click()
  await page.waitForTimeout(400)
  expect(await page.title()).not.toContain('*')
  expect((await graph(page)).coords).toEqual(before.coords)

  // 重新预览，改选单键工具：面板先结束，新键落在恢复后的 9 原子上。
  await page.evaluate(() => window.ketcher!.editor.selection({ atoms: [0, 1, 2, 3, 4, 5, 6, 7, 8] }))
  await page.getByRole('button', { name: '结构透视', exact: true }).click()
  const again = page.getByRole('dialog', { name: '结构透视' })
  await again.getByLabel('X轴角度').fill('25')
  await again.getByLabel('Y轴角度').fill('-15')
  await page.locator('.left-tool-panel').getByTestId('mold-bonds').click()
  await expect(page.getByRole('dialog', { name: '结构透视' })).toHaveCount(0)
  const canvas = await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').boundingBox()
  await page.mouse.move(canvas!.x + 70, canvas!.y + canvas!.height * 0.45)
  await page.mouse.down()
  await page.mouse.move(canvas!.x + 115, canvas!.y + canvas!.height * 0.45 + 12, { steps: 6 })
  await page.mouse.up()
  await page.waitForTimeout(400)
  const edited = await graph(page)
  expect(edited.atoms).toHaveLength(11)
  expect(edited.bonds).toHaveLength(10)
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(300)
  expect(await graph(page)).toMatchObject({ atoms: before.atoms, bonds: before.bonds })
  await page.keyboard.press('Control+y')
  await page.waitForTimeout(300)
  const redone = await graph(page)
  expect(redone.atoms).toHaveLength(11)
  expect(redone.bonds).toHaveLength(10)
  expect(redone.kinds).toEqual([2, 9])

  const saved = info.outputPath('perspective-with-bond.mold'), reopened = info.outputPath('perspective-with-bond-reopened.mold')
  await saveMold(page, app, saved, /^另存为/)
  await copyFile(saved, reopened)
  await openFile(page, app, reopened)
  await page.waitForTimeout(400)
  expect((await graph(page)).atoms).toHaveLength(11)
  expect((await graph(page)).bonds).toHaveLength(10)
})

test('透视完成只记一步并恢复保存点', async ({}, info) => {
  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCOc1ccccc1'))
  await saveMold(page, app, info.outputPath('perspective-finish.mold'))
  await continueFromSavedCopy(page, info.outputPath('perspective-finish.mold'))
  expect(await page.title()).not.toContain('*')
  await page.evaluate(() => window.ketcher!.editor.selection({ atoms: [0, 1, 2, 3, 4, 5, 6, 7, 8] }))
  await page.getByRole('button', { name: '结构透视', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '结构透视' })
  await dialog.getByLabel('X轴角度').fill('25')
  await dialog.getByLabel('Y轴角度').fill('-15')
  await dialog.getByRole('button', { name: '完成', exact: true }).click()
  await page.waitForTimeout(300)
  expect(await page.title()).toContain('*')
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(400)
  expect(await page.title()).not.toContain('*')
  await page.keyboard.press('Control+y')
  await page.waitForTimeout(400)
  expect(await page.title()).toContain('*')
})

test('导入对话框只放行标签栏，遮罩内画布拖画不修改原稿', async ({}, info) => {
  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  await saveMold(page, app, info.outputPath('modal-before.mold'))
  await continueFromSavedCopy(page, info.outputPath('modal-before.mold'))
  await page.locator('.left-tool-panel').getByTestId('mold-bonds').click()
  const dialog = await openImport(page)
  await dialog.getByLabel('结构文本').fill('CCO')
  const before = await graph(page)
  const canvas = await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').boundingBox()
  const draw = async () => {
    await page.mouse.move(canvas!.x + 65, canvas!.y + canvas!.height * 0.5)
    await page.mouse.down()
    await page.mouse.move(canvas!.x + 107, canvas!.y + canvas!.height * 0.5 + 15, { steps: 6 })
    await page.mouse.up()
    await page.waitForTimeout(300)
  }
  await draw()
  expect(await graph(page)).toMatchObject({ atoms: before.atoms, bonds: before.bonds })
  expect(await page.title()).not.toContain('*')
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await page.waitForTimeout(200)
  await draw()
  expect((await graph(page)).atoms).toHaveLength(8)
  expect((await graph(page)).bonds).toHaveLength(7)
})

test('芳香化实际引擎转换已启动后切稿也丢弃结果，B 不被写入', async ({}, info) => {
  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('C1=CC=CC=C1.CC'))
  await saveMold(page, app, info.outputPath('convert-A0.mold'))
  await continueFromSavedCopy(page, info.outputPath('convert-A0.mold'))
  // Web 上已保存的图稿是从下载的副本重开的，坐标以重开后的为准。桌面这一步不变。
  const aBefore = await graph(page)
  await page.getByTestId('new-document-tab').click()
  await page.waitForTimeout(400)
  await page.evaluate(() => window.ketcher!.setMolecule('C1=CC=CC=C1.O'))
  await saveMold(page, app, info.outputPath('convert-B0.mold'))
  await continueFromSavedCopy(page, info.outputPath('convert-B0.mold'))
  const bBefore = await graph(page)
  await page.getByRole('tab').first().locator('.document-tab-name').click()
  await page.waitForTimeout(400)

  await page.evaluate(() => {
    const ketcher = window.ketcher as unknown as { _indigo: { aromatize: (struct: unknown) => Promise<unknown> } }
    const original = ketcher._indigo.aromatize
    const gate: ServiceGate = { hits: 0 }
    ;(window as unknown as { __t05Gate?: ServiceGate }).__t05Gate = gate
    ketcher._indigo.aromatize = async function (this: unknown, struct: unknown) {
      const result = await original.call(this, struct)
      gate.hits += 1
      if (gate.hits === 1) await new Promise<void>((resolve) => { gate.release = resolve })
      return result
    }
  })
  await page.getByTestId('mold-aromatize').click()
  await waitHeld(page)
  await page.getByRole('tab').nth(1).locator('.document-tab-name').click()
  await page.waitForTimeout(300)
  await releaseHeld(page)
  expect(await graph(page)).toMatchObject({ atoms: bBefore.atoms, bonds: bBefore.bonds })
  expect(await page.title()).not.toContain('*')
  await page.getByRole('tab').first().locator('.document-tab-name').click()
  await page.waitForTimeout(300)
  expect(await graph(page)).toMatchObject({ atoms: aBefore.atoms, bonds: aBefore.bonds })
  expect(await page.title()).not.toContain('*')
})

test('透视未完成时普通保存和另存只写已确认坐标，取消后画布与文件一致', async ({}, info) => {
  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCOc1ccccc1'))
  const aPath = info.outputPath('preview-save-base.mold')
  await saveMold(page, app, aPath)
  await continueFromSavedCopy(page, aPath)
  const baseShape = await moldShape(aPath)
  const before = await coords(page)
  await page.evaluate(() => window.ketcher!.editor.selection('all'))
  await page.getByRole('button', { name: '结构透视', exact: true }).click()
  let dialog = page.getByRole('dialog', { name: '结构透视' })
  await dialog.getByLabel('X轴角度').fill('55')
  await dialog.getByLabel('Y轴角度').fill('-35')
  expect(await coords(page)).not.toEqual(before)
  if (app) await page.keyboard.press('Control+s')
  else {
    // Web 上已有文件名的图稿按保存会直接下载一份副本，不再询问。把这份副本存回原处，下面核对的就是它。
    const downloading = page.waitForEvent('download')
    await page.keyboard.press('Control+s')
    await (await downloading).saveAs(aPath)
  }
  await page.waitForTimeout(500)
  expect(await moldShape(aPath)).toEqual(baseShape)
  await dialog.getByRole('button', { name: '关闭' }).click()
  await page.waitForTimeout(300)
  expect(await page.title()).not.toContain('*')
  expect(await coords(page)).toEqual(before)

  await page.evaluate(() => window.ketcher!.editor.selection('all'))
  await page.getByRole('button', { name: '结构透视', exact: true }).click()
  dialog = page.getByRole('dialog', { name: '结构透视' })
  await dialog.getByLabel('X轴角度').fill('55')
  await dialog.getByLabel('Y轴角度').fill('-35')
  const bPath = info.outputPath('preview-save-during.mold')
  await saveMold(page, app, bPath, /^另存为/)
  expect(await dialog.isVisible()).toBe(true)
  expect(await moldShape(bPath)).toEqual(baseShape)
  await dialog.getByRole('button', { name: '关闭' }).click()
  await page.waitForTimeout(300)
  expect(await page.title()).not.toContain('*')
  expect(await coords(page)).toEqual(before)

  const reopened = info.outputPath('preview-save-reopened.mold')
  await copyFile(bPath, reopened)
  await openFile(page, app, reopened)
  await page.waitForTimeout(400)
  expect(await coords(page)).toEqual(before)
  expect(await moldShape(reopened)).toEqual(baseShape)
})

test('透视中打开样式设计会结束预览并恢复发起稿', async ({}, info) => {
  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCOc1ccccc1'))
  await saveMold(page, app, info.outputPath('perspective-settings.mold'))
  await continueFromSavedCopy(page, info.outputPath('perspective-settings.mold'))
  const before = await graph(page)
  await page.evaluate(() => window.ketcher!.editor.selection('all'))
  await page.getByRole('button', { name: '结构透视', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '结构透视' })
  await dialog.getByLabel('X轴角度').fill('55')
  await dialog.getByLabel('Y轴角度').fill('-35')
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: /^工具/ }).click()
  await page.locator('.menu-command-list').getByRole('button', { name: /^设置/ }).click()
  const settings = page.getByRole('dialog', { name: '样式设计', exact: true })
  await expect(settings).toBeVisible()
  await settings.getByRole('button', { name: '取消', exact: true }).click()
  await page.waitForTimeout(300)
  expect(await page.getByRole('dialog', { name: '结构透视' }).count()).toBe(0)
  expect(await graph(page)).toMatchObject({ atoms: before.atoms, bonds: before.bonds })
  expect(await page.title()).not.toContain('*')
})

test('芳香化最后一次快照返回前画的新键不被迟到结果覆盖', async ({}, info) => {
  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('C1=CC=CC=C1.CC'))
  await saveMold(page, app, info.outputPath('aromatic-same-doc.mold'))
  await page.locator('.left-tool-panel').getByTestId('mold-bonds').click()
  const before = await graph(page)
  await page.evaluate(() => {
    const ketcher = window.ketcher as unknown as {
      structService: { aromatize: (args: unknown) => Promise<unknown> }
      getKet: () => Promise<string>
    }
    const originalAromatize = ketcher.structService.aromatize
    const originalGetKet = ketcher.getKet
    const gate: ServiceGate & { converted?: boolean } = { hits: 0 }
    ;(window as unknown as { __t05Gate?: typeof gate }).__t05Gate = gate
    ketcher.structService.aromatize = async function (this: unknown, args: unknown) {
      const result = await originalAromatize.call(this, args)
      gate.converted = true
      return result
    }
    ketcher.getKet = async function (this: unknown) {
      const result = await originalGetKet.call(this)
      if (gate.converted && !gate.release) await new Promise<void>((resolve) => { gate.release = resolve })
      return result
    }
  })
  await page.getByTestId('mold-aromatize').click()
  await waitHeld(page)
  const canvas = await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').boundingBox()
  await page.mouse.move(canvas!.x + 60, canvas!.y + canvas!.height * 0.6)
  await page.mouse.down()
  await page.mouse.move(canvas!.x + 105, canvas!.y + canvas!.height * 0.6 + 12, { steps: 6 })
  await page.mouse.up()
  await page.waitForTimeout(400)
  const during = await graph(page)
  expect(during.atoms).toHaveLength(before.atoms.length + 2)
  expect(during.bonds).toHaveLength(before.bonds.length + 1)
  await releaseHeld(page)
  expect(await graph(page)).toMatchObject({ atoms: during.atoms, bonds: during.bonds })

  await page.keyboard.press('Control+z')
  await page.waitForTimeout(300)
  expect(await graph(page)).toMatchObject({ atoms: before.atoms, bonds: before.bonds })
  await page.keyboard.press('Control+y')
  await page.waitForTimeout(300)
  const redone = await graph(page)
  expect(redone.atoms).toHaveLength(during.atoms.length)
  expect(redone.bonds).toHaveLength(during.bonds.length)
  expect(redone.kinds).toEqual(during.kinds)

  const saved = info.outputPath('aromatic-same-doc-after.mold'), reopened = info.outputPath('aromatic-same-doc-reopened.mold')
  await saveMold(page, app, saved, /^另存为/)
  await copyFile(saved, reopened)
  await openFile(page, app, reopened)
  await page.waitForTimeout(400)
  expect((await graph(page)).atoms).toHaveLength(10)
  expect((await graph(page)).bonds).toHaveLength(8)
})

test('芳香化与去芳香化保留文字段落右对齐，重开一致', async ({}, info) => {
  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('C1=CC=CC=C1.CC'))
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  await page.locator('.bottom-view-bar').getByTestId('mold-text').click()
  await canvas.click({ position: { x: 140, y: 160 } })
  const edit = page.getByTestId('inline-text-editor')
  await edit.fill('BBBBBBBBBB')
  await edit.press('Shift+Enter')
  await page.keyboard.insertText('Z')
  await edit.press('Control+a')
  await page.getByTestId('text-format-toolbar').getByRole('button', { name: '右对齐', exact: true }).click()
  await edit.press('Enter')
  await page.waitForTimeout(300)
  const annotation = () => page.evaluate(() => {
    const struct = window.ketcher!.editor.struct()
    const rows = JSON.parse([...struct.texts.values()][0].content).root.children.map((row: { alignment?: string; format?: string; children: Array<{ text?: string; format?: number }> }) => ({
      alignment: row.alignment ?? row.format ?? 'left',
      text: row.children.map((run) => run.text ?? '').join(''),
      bold: row.children.some((run) => ((run.format ?? 0) & 1) === 1),
    }))
    const boxes = [...document.querySelectorAll('text[data-text-id] tspan')].filter((node) => ['BBBBBBBBBB', 'Z'].includes(node.textContent ?? '')).map((node) => {
      const rect = node.getBoundingClientRect()
      return { text: node.textContent, right: rect.right }
    })
    return { rows, boxes, bonds: [...struct.bonds.values()].map((bond) => bond.type) }
  })
  const before = await annotation()
  expect(before.rows.every((row: { alignment: string }) => row.alignment === 'right')).toBe(true)
  await saveMold(page, app, info.outputPath('align-before.mold'))
  await page.getByTestId('mold-aromatize').click()
  await page.waitForTimeout(700)
  const after = await annotation()
  expect(after.rows).toEqual(before.rows)
  expect(after.bonds.slice(0, 6).every((type) => type === 4)).toBe(true)
  const rightEdges = after.boxes.map((box) => box.right)
  expect(Math.max(...rightEdges) - Math.min(...rightEdges)).toBeLessThan(1.5)
  const saved = info.outputPath('align-after.mold'), reopened = info.outputPath('align-reopened.mold')
  await saveMold(page, app, saved, /^另存为/)
  await copyFile(saved, reopened)
  await openFile(page, app, reopened)
  await page.waitForTimeout(400)
  expect((await annotation()).rows).toEqual(before.rows)
})

test('闭环后画的环键与独立 C–O 各自归属，不按数字 ID 串键', async ({}, info) => {
  const { page, app } = await launchApp()
  const hex = Array.from({ length: 6 }, (_, index) => ({ label: 'C', location: [Math.cos(index * Math.PI / 3), Math.sin(index * Math.PI / 3), 0] }))
  const ket = {
    root: { nodes: [{ $ref: 'mol0' }, { $ref: 'mol1' }] },
    mol0: { type: 'molecule', atoms: hex, bonds: [0, 1, 2, 3, 4].map((index) => ({ type: index % 2 === 0 ? 2 : 1, atoms: [index, index + 1] })) },
    mol1: { type: 'molecule', atoms: [{ label: 'C', location: [4, 0, 0] }, { label: 'O', location: [5, 0, 0] }], bonds: [{ type: 1, atoms: [0, 1] }] },
  }
  await page.evaluate(async (text) => { await window.ketcher!.setMolecule(text) }, JSON.stringify(ket))
  await page.waitForTimeout(300)
  await page.locator('.left-tool-panel').getByTestId('mold-bonds').click()
  const first = await atomPoint(page, 0)
  const last = await atomPoint(page, 5)
  await page.mouse.move(first.x, first.y)
  await page.mouse.down()
  await page.mouse.move(last.x, last.y, { steps: 8 })
  await page.mouse.up()
  await page.waitForTimeout(300)
  expect((await graph(page)).bonds).toHaveLength(7)
  await saveMold(page, app, info.outputPath('ring-open-closed.mold'))
  await page.getByTestId('mold-aromatize').click()
  await page.waitForTimeout(800)
  const bondType = (begin: number, end: number) => (graphBond: { begin: number; end: number; type: number }) =>
    (graphBond.begin === begin && graphBond.end === end) || (graphBond.begin === end && graphBond.end === begin)
  const after = await graph(page)
  const ringTypes = after.bonds.filter((bond) => bond.begin < 6 && bond.end < 6).map((bond) => bond.type)
  expect(ringTypes.every((type) => type === 4)).toBe(true)
  expect(after.bonds.some((bond) => bondType(6, 7)(bond) && bond.type === 1)).toBe(true)
  await page.getByTestId('mold-aromatize').click()
  await page.waitForTimeout(800)
  const twice = await graph(page)
  expect(twice.bonds.filter((bond) => bond.begin < 6 && bond.end < 6).every((bond) => bond.type !== 4)).toBe(true)
  expect(twice.bonds.some((bond) => bondType(6, 7)(bond) && bond.type === 1)).toBe(true)
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(300)
  await page.keyboard.press('Control+y')
  await page.waitForTimeout(300)

  const saved = info.outputPath('ring-after.mold'), reopened = info.outputPath('ring-reopened.mold')
  await saveMold(page, app, saved, /^另存为/)
  const components = await moldComponents(saved)
  const ring = components.find((component) => component.labels.length === 6)!
  const co = components.find((component) => component.labels.length === 2)!
  expect(ring.bonds).toHaveLength(6)
  expect(ring.bonds.every((bond) => bond.type !== 4)).toBe(true)
  expect(co.bonds.map((bond) => bond.type)).toEqual([1])
  await copyFile(saved, reopened)
  await openFile(page, app, reopened)
  await page.waitForTimeout(400)
  expect((await graph(page)).atoms).toHaveLength(8)
})

test('两个不同格式的文字对象重开后各留原文与对齐', async ({}, info) => {
  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('C1=CC=CC=C1.CC'))
  await textAt(page, 130, 135, 'FIRST JUSTIFIED NOTE', '两端对齐')
  await textAt(page, 200, 330, 'SECOND RIGHT NOTE', '右对齐')
  const before = await paragraphs(page)
  expect(before.map((text) => text.rows[0].text)).toEqual(['FIRST JUSTIFIED NOTE', 'SECOND RIGHT NOTE'])
  await saveMold(page, app, info.outputPath('two-notes.mold'))
  const copy = info.outputPath('two-notes-copy.mold')
  await copyFile(info.outputPath('two-notes.mold'), copy)
  await openFile(page, app, copy)
  await page.waitForTimeout(400)
  const opened = await paragraphs(page)
  expect(opened.map((text) => text.rows)).toEqual(before.map((text) => text.rows))
  const resaved = info.outputPath('two-notes-resaved.mold')
  await saveMold(page, app, resaved, /^另存为/)
  await copyFile(resaved, info.outputPath('two-notes-reopened.mold'))
  await openFile(page, app, info.outputPath('two-notes-reopened.mold'))
  await page.waitForTimeout(400)
  expect((await paragraphs(page)).map((text) => text.rows)).toEqual(before.map((text) => text.rows))
})

test('文字对象位置相反且正文相同时仍按各自对象恢复格式', async ({}, info) => {
  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('C1=CC=CC=C1.CC'))
  await textAt(page, 200, 330, 'SAME BODY', '右对齐')
  await textAt(page, 130, 135, 'SAME BODY', '两端对齐')
  const before = await paragraphs(page)
  expect(before.map((text) => text.rows[0].alignment).sort()).toEqual(['justify', 'right'])
  await saveMold(page, app, info.outputPath('two-notes-reverse.mold'))
  const copy = info.outputPath('two-notes-reverse-copy.mold')
  await copyFile(info.outputPath('two-notes-reverse.mold'), copy)
  await openFile(page, app, copy)
  await page.waitForTimeout(400)
  const opened = await paragraphs(page)
  expect(opened.map((text) => text.rows).sort()).toEqual(before.map((text) => text.rows).sort())
})

test('删除并补回 C–O 键后再芳香化仍按端点归属', async ({}, info) => {
  const { page, app } = await launchApp()
  const hex = Array.from({ length: 6 }, (_, index) => ({ label: 'C', location: [Math.cos(index * Math.PI / 3), Math.sin(index * Math.PI / 3), 0] }))
  const ket = {
    root: { nodes: [{ $ref: 'mol0' }, { $ref: 'mol1' }] },
    mol0: { type: 'molecule', atoms: hex, bonds: [0, 1, 2, 3, 4].map((index) => ({ type: index % 2 === 0 ? 2 : 1, atoms: [index, index + 1] })) },
    mol1: { type: 'molecule', atoms: [{ label: 'C', location: [4, 0, 0] }, { label: 'O', location: [5, 0, 0] }], bonds: [{ type: 1, atoms: [0, 1] }] },
  }
  await page.evaluate(async (text) => { await window.ketcher!.setMolecule(text) }, JSON.stringify(ket))
  await page.waitForTimeout(300)
  await page.locator('.left-tool-panel').getByTestId('mold-bonds').click()
  const first = await atomPoint(page, 0)
  const last = await atomPoint(page, 5)
  await page.mouse.move(first.x, first.y)
  await page.mouse.down()
  await page.mouse.move(last.x, last.y, { steps: 8 })
  await page.mouse.up()
  await page.waitForTimeout(300)
  await saveMold(page, app, info.outputPath('ring-renumber-base.mold'))

  await page.locator('.left-tool-panel').getByTestId('mold-erase').click()
  const c = await atomPoint(page, 6)
  const o = await atomPoint(page, 7)
  await page.mouse.click((c.x + o.x) / 2, (c.y + o.y) / 2)
  await page.waitForTimeout(300)
  await page.locator('.left-tool-panel').getByTestId('mold-bonds').click()
  await page.mouse.move(c.x, c.y)
  await page.mouse.down()
  await page.mouse.move(o.x, o.y, { steps: 8 })
  await page.mouse.up()
  await page.waitForTimeout(300)
  await page.getByTestId('mold-aromatize').click()
  await page.waitForTimeout(800)
  const graphAfter = await graph(page)
  expect(graphAfter.bonds.filter((bond) => bond.begin < 6 && bond.end < 6).every((bond) => bond.type === 4)).toBe(true)
  expect(graphAfter.bonds.some((bond) => ((bond.begin === 6 && bond.end === 7) || (bond.begin === 7 && bond.end === 6)) && bond.type === 1)).toBe(true)
  await saveMold(page, app, info.outputPath('ring-renumber-after.mold'), /^另存为/)
})

test('透视未完成时全选和部分选区 SVG 都使用已确认几何', async ({}, info) => {  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCOc1ccccc1.CC'))
  await saveMold(page, app, info.outputPath('selected-base.mold'))
  const geometry = async (file: string) => {
    const svg = await readFile(file, 'utf8')
    return page.evaluate((xml) => {
      const root = new DOMParser().parseFromString(xml, 'image/svg+xml')
      return [...root.querySelectorAll('path[data-testid="bond"]')].map((element) => {
        const numbers = (element.getAttribute('d')!.match(/[-+]?(?:\d*\.\d+|\d+)(?:e[+-]?\d+)?/gi) ?? []).map(Number)
        return [element.getAttribute('data-bondid'), Number((numbers[2] - numbers[0]).toFixed(2)), Number((numbers[3] - numbers[1]).toFixed(2))]
      })
    }, svg)
  }
  await page.evaluate(() => window.ketcher!.editor.selection('all'))
  const base = info.outputPath('selected-before.svg')
  await exportSvg(page, app, base)
  await page.getByRole('button', { name: '结构透视', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '结构透视' })
  await dialog.getByLabel('X轴角度').fill('55')
  await dialog.getByLabel('Y轴角度').fill('-35')
  await page.evaluate(() => window.ketcher!.editor.selection('all'))
  const during = info.outputPath('selected-during.svg')
  await exportSvg(page, app, during)
  expect(await geometry(during)).toEqual(await geometry(base))
  await page.evaluate(() => window.ketcher!.editor.selection({ atoms: [0, 1, 2, 3, 4, 5, 6, 7, 8], bonds: [0, 1, 2, 3, 4, 5, 6, 7, 8] }))
  const partial = info.outputPath('selected-partial.svg')
  await exportSvg(page, app, partial)
  const partialGeometry = await geometry(partial)
  expect(partialGeometry).toHaveLength(9)
  expect(partialGeometry.map((entry) => entry[0])).not.toContain('9')
  await dialog.getByRole('button', { name: '完成', exact: true }).click()
  await page.waitForTimeout(300)
  await page.evaluate(() => window.ketcher!.editor.selection('all'))
  const finished = info.outputPath('selected-finished.svg')
  await exportSvg(page, app, finished)
  expect(await geometry(finished)).not.toEqual(await geometry(base))
})

test('删除前置 F 造成编号缺口后，透视只移动选中分子且取消精确还原', async ({}, info) => {
  const { page, app } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('F.CCOc1ccccc1.CN'))
  const all = await page.evaluate(() => {
    const struct = window.ketcher!.editor.struct()
    const render = window.ketcher!.editor.render
    const rect = render.clientArea.getBoundingClientRect()
    const fluorine = [...struct.atoms.entries()].find(([, atom]) => atom.label === 'F')!
    return {
      id: fluorine[0],
      x: rect.left + (fluorine[1].pp.x * render.options.microModeScale - render.viewBox.minX) * render.options.zoom,
      y: rect.top + (fluorine[1].pp.y * render.options.microModeScale - render.viewBox.minY) * render.options.zoom,
    }
  })
  await page.locator('.left-tool-panel').getByTestId('mold-select-rectangle').click()
  await page.mouse.move(all.x - 15, all.y - 16)
  await page.mouse.down()
  await page.mouse.move(all.x + 16, all.y + 17, { steps: 8 })
  await page.mouse.up()
  await page.keyboard.press('Delete')
  await page.waitForTimeout(400)
  const clean = await graph(page)
  expect(clean.atoms).toHaveLength(11)
  expect(Math.min(...clean.atoms.map((atom) => atom.id))).toBe(1)
  expect(Math.max(...clean.atoms.map((atom) => atom.id))).toBe(11)
  await saveMold(page, app, info.outputPath('gap-before.mold'))
  const group = clean.atoms.slice(0, 9).map((atom) => atom.id)
  const background = clean.atoms.slice(9)
  await page.evaluate((ids) => window.ketcher!.editor.selection({ atoms: ids }), group)
  await page.getByRole('button', { name: '结构透视', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '结构透视' })
  await dialog.getByLabel('X轴角度').fill('55')
  await dialog.getByLabel('Y轴角度').fill('-35')
  const preview = await graph(page)
  expect(preview.atoms.filter((atom) => background.some((item) => item.id === atom.id))).toEqual(background)
  expect(preview.atoms.filter((atom) => group.includes(atom.id))).not.toEqual(clean.atoms.filter((atom) => group.includes(atom.id)))
  await dialog.getByRole('button', { name: '关闭' }).click()
  await page.waitForTimeout(300)
  expect(await graph(page)).toEqual(clean)
  const cancelled = info.outputPath('gap-cancelled.mold')
  await saveMold(page, app, cancelled, /^另存为/)
  const components = await moldComponents(cancelled)
  const nine = components.find((component) => component.labels.length === 9)!
  const two = components.find((component) => component.labels.length === 2)!
  expect(nine.bonds).toHaveLength(9)
  expect(two.bonds).toHaveLength(1)
  await copyFile(cancelled, info.outputPath('gap-reopened.mold'))
  await openFile(page, app, info.outputPath('gap-reopened.mold'))
  await page.waitForTimeout(400)
  expect((await graph(page)).atoms).toHaveLength(11)
})
