import path from 'node:path'
import { build } from 'vite'
import { expect, test, type Page } from '@playwright/test'
import { closeApps, launchApp, mockSaveDialog, saveThroughToolbar, waitForTabEditor } from './helpers'
import type * as Runtime from './helpers/isotopeRuntime'

declare global { interface Window { isotopeProbe: typeof Runtime } }
let bundle: string

test.beforeAll(async () => {
  const output = await build({ configFile: false, publicDir: false, logLevel: 'error',
    resolve: { alias: { events: 'events/' } }, define: { global: 'globalThis', 'process.env.NODE_ENV': '"production"' },
    build: { write: false, minify: false, lib: { entry: path.resolve('tests/e2e/helpers/isotopeRuntime.ts'), name: 'isotopeProbe', formats: ['iife'] } },
  })
  const result = Array.isArray(output) ? output[0] : output
  if (!('output' in result)) throw new Error('Expected an in-memory runtime bundle')
  const chunk = result.output.find((item) => item.type === 'chunk')
  if (!chunk || chunk.type !== 'chunk') throw new Error('Missing runtime chunk')
  bundle = chunk.code
})
test.afterEach(closeApps)

async function start() {
  const { page } = await launchApp()
  await page.evaluate((code) => { (0, eval)(code) }, bundle)
  return page
}
async function chooseRectangle(page: Page) {
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
}
async function load(page: Page, smiles: string) {
  await page.evaluate((input) => window.ketcher!.setMolecule(input), smiles)
  await chooseRectangle(page)
  // Entering a selection tool can select newly imported objects; clear only after that tool event.
  expect(await page.evaluate(() => { window.ketcher!.editor.selection(null); return window.ketcher!.editor.selection() })).toBeNull()
}
async function calculate(page: Page, name: string) {
  const evidence = await page.evaluate(async () => {
    const k = window.ketcher!
    const read = async () => ({ ket: await k.getKet(), selection: JSON.stringify(k.editor.selection()),
      ptr: k.editor.historyPtr, length: k.editor.historyStack.length,
      tabs: [...document.querySelectorAll('.document-tab')].map((tab) => tab.textContent),
      ids: [...k.editor.struct().atoms.keys()], bonds: [...k.editor.struct().bonds.keys()] })
    const before = await read()
    const tabId = document.querySelector<HTMLElement>('.editor-tab-content.active')!.dataset.tabId!
    const result = await window.isotopeProbe.calculateTarget(k, { tabId, documentId: tabId,
      revision: k.editor.historyPtr, selectionRevision: 1 })
    return { before, result, after: await read() }
  })
  expect(evidence.after).toEqual(evidence.before)
  if (evidence.result.inputs) {
    const target = evidence.result.target
    if (target.status !== 'ready' && target.status !== 'empty') throw new Error(target.status)
    expect(evidence.result.inputs.every((input) => input === target.ket)).toBe(true)
  }
  await test.info().attach(name, { body: JSON.stringify(evidence, null, 2), contentType: 'application/json' })
  return evidence.result
}
async function components(page: Page) {
  return page.evaluate(() => {
    const s = window.ketcher!.editor.struct()
    const pending = new Set(s.atoms.keys())
    const results: { atoms: number[]; bonds: number[] }[] = []
    while (pending.size) {
      const atoms = new Set<number>([pending.values().next().value!])
      const queue = [...atoms]
      pending.delete(queue[0])
      while (queue.length) {
        const id = queue.pop()!
        for (const bond of s.bonds.values()) {
          const other = bond.begin === id ? bond.end : bond.end === id ? bond.begin : undefined
          if (other !== undefined && pending.delete(other)) { atoms.add(other); queue.push(other) }
        }
      }
      results.push({ atoms: [...atoms], bonds: [...s.bonds.entries()]
        .filter(([, bond]) => atoms.has(bond.begin) && atoms.has(bond.end)).map(([id]) => id) })
    }
    return results
  })
}
async function points(page: Page, ids: number[]) {
  return page.evaluate((atoms) => {
    const editor = window.ketcher!.editor
    const rect = editor.render.clientArea.getBoundingClientRect()
    return atoms.map((id) => {
      const p = window.isotopeProbe.atomPosition(editor, id)
      return { x: rect.left + p.x, y: rect.top + p.y }
    })
  }, ids)
}
async function selectBox(page: Page, ids: number[], lasso = false) {
  await page.locator('.bottom-view-bar').getByTestId(lasso ? 'mold-select-lasso' : 'mold-select-rectangle').click()
  const positions = await points(page, ids)
  const x1 = Math.min(...positions.map((p) => p.x)) - 18
  const y1 = Math.min(...positions.map((p) => p.y)) - 18
  const x2 = Math.max(...positions.map((p) => p.x)) + 18
  const y2 = Math.max(...positions.map((p) => p.y)) + 18
  await page.mouse.move(x1, y1)
  await page.mouse.down()
  if (lasso) {
    for (const [x, y] of [[x2, y1 - 5], [x2 + 5, y2], [x1 - 5, y2 + 3], [x1, y1]]) await page.mouse.move(x, y, { steps: 5 })
  } else await page.mouse.move(x2, y2, { steps: 6 })
  await page.mouse.up()
}
async function requestProperties(page: Page, name: string) {
  const evidence = await page.evaluate(async () => {
    const k = window.ketcher!
    const read = async () => ({ ket: await k.getKet(), selection: JSON.stringify(k.editor.selection()),
      ptr: k.editor.historyPtr, length: k.editor.historyStack.length, title: document.title,
      saved: document.querySelector('[data-testid="document-state"]')?.textContent,
      tabs: [...document.querySelectorAll('.document-tab')].map((tab) => tab.textContent) })
    const before = await read()
    const inputs: string[] = []
    const service = new Proxy(k.structService, { get(actual, key) {
      if (key === 'calculate') return (...args: Parameters<typeof actual.calculate>) => { inputs.push(args[0].struct); return actual.calculate(...args) }
      const value = Reflect.get(actual, key)
      return typeof value === 'function' ? value.bind(actual) : value
    } })
    const tabId = document.querySelector<HTMLElement>('.editor-tab-content.active')!.dataset.tabId!
    const context = { tabId, documentId: tabId, revision: k.editor.historyPtr, session: {},
      signal: new AbortController().signal, ketcher: { editor: k.editor, structService: service } }
    const states: Runtime.ChemicalPropertiesState[] = []
    const controller = window.isotopeProbe.createChemicalPropertiesRequest({ readCurrent: () => context,
      subscribeInvalidation: () => () => {}, onState: (state) => states.push(state) })
    const completion = await controller.request()
    const state = states.at(-1)!
    const published = [...states]
    controller.dispose()
    return { before, after: await read(), completion, state, published, inputs }
  })
  expect(evidence.after).toEqual(evidence.before)
  expect(evidence.completion.status).toBe('committed')
  if (evidence.state.status === 'ready') {
    expect(evidence.inputs.length).toBe(2)
    const ket = evidence.state.target.ket
    expect(evidence.inputs.every((input) => input === ket)).toBe(true)
  } else expect(evidence.inputs).toEqual([])
  await test.info().attach(name, { body: JSON.stringify(evidence, null, 2), contentType: 'application/json' })
  return evidence.state
}
function sameProperties(actual: Runtime.ChemicalPropertiesState, expected: Runtime.ChemicalPropertiesState) {
  expect(actual.status).toBe('ready')
  expect(expected.status).toBe('ready')
  if (actual.status !== 'ready' || expected.status !== 'ready') throw new Error('Expected valid properties')
  expect(actual.properties).toEqual(expected.properties)
  expect(actual.composition).toEqual(expected.composition)
  expect(actual.distribution).toEqual(expected.distribution)
}
function equalCalculation(actual: Awaited<ReturnType<typeof calculate>>, expected: Awaited<ReturnType<typeof calculate>>) {
  expect(actual.target.status).toBe('ready')
  expect(actual.properties).toEqual(expected.properties)
  expect(actual.composition).toEqual(expected.composition)
  expect(actual.distribution).toEqual(expected.distribution)
}

test('07A2: unstripped empty canvas and template benzene use the existing public engine', async () => {
  const page = await start()
  const raw = async () => page.evaluate(async () => {
    const k = window.ketcher!
    const ket = await k.getKet()
    const beforeSelection = JSON.stringify(k.editor.selection())
    const ptr = k.editor.historyPtr
    const composition = await window.isotopeProbe.getIsotopeComposition(ket, k.structService)
    return { ket, composition, distribution: window.isotopeProbe.calculateIsotopeDistribution(composition),
      unchanged: ket === await k.getKet(), selectionUnchanged: beforeSelection === JSON.stringify(k.editor.selection()), ptrUnchanged: ptr === k.editor.historyPtr }
  })
  const empty = await raw()
  expect(empty.composition).toMatchObject({ kind: 'known', elements: {} })
  expect(empty.distribution.status).toBe('empty-composition')
  await page.locator('.left-tool-panel').getByTestId('mold-template-lib').click()
  await page.getByTestId('template-search').fill('benzene')
  const template = page.getByTestId('template-select-official-218-benzene')
  await template.click()
  await expect(template).toHaveAttribute('data-template-selected', 'true')
  await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').click({ position: { x: 760, y: 520 } })
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(6)
  const benzene = await raw()
  expect(JSON.parse(benzene.ket)).toMatchObject({ ket_version: '2.0.0', root: { connections: [], templates: [] } })
  expect(benzene.composition).toMatchObject({ kind: 'known', elements: { C: 6, H: 6 } })
  expect(benzene.distribution.status).toBe('ok')
  if (benzene.distribution.status === 'ok') {
    expect(benzene.distribution.peaks[0].mass).toBeCloseTo(78.04695019338, 9)
    expect(benzene.distribution.peaks[0].relativeIntensity).toBe(100)
  }
  for (const result of [empty, benzene]) expect([result.unchanged, result.selectionUnchanged, result.ptrUnchanged]).toEqual([true, true, true])
  await test.info().attach('raw-editor-snapshots', { body: JSON.stringify({ empty, benzene }, null, 2), contentType: 'application/json' })
})

test('07A3: raw click, rectangle and lasso selection matrix preserves the editor', async () => {
  test.setTimeout(120_000)
  const page = await start()
  await load(page, 'c1ccccc1')
  const benzene = await calculate(page, 'benzene-alone')
  await load(page, 'CCO')
  const ethanol = await calculate(page, 'ethanol-alone')
  await load(page, 'c1ccccc1.CCO')
  const pair = await components(page)
  const ring = pair.find((part) => part.atoms.length === 6)!
  const alcohol = pair.find((part) => part.atoms.length === 3)!
  expect((await calculate(page, 'no-selection')).target.status).toBe('selection-required')
  const atomPoint = (await points(page, [ring.atoms[0]]))[0]
  await page.mouse.click(atomPoint.x, atomPoint.y)
  expect((await calculate(page, 'one-atom')).target.status).toBe('partial-selection')
  const bondEnds = await page.evaluate((id) => {
    const b = window.ketcher!.editor.struct().bonds.get(id)!
    return [b.begin, b.end]
  }, ring.bonds[0])
  const endpoints = await points(page, bondEnds)
  await page.mouse.click((endpoints[0].x + endpoints[1].x) / 2, (endpoints[0].y + endpoints[1].y) / 2)
  expect((await calculate(page, 'one-bond')).target.status).toBe('partial-selection')
  const ringPoints = await points(page, ring.atoms)
  const middle = (Math.min(...ringPoints.map((p) => p.x)) + Math.max(...ringPoints.map((p) => p.x))) / 2
  const half = ring.atoms.filter((_, index) => ringPoints[index].x < middle - 1)
  await selectBox(page, half)
  expect((await calculate(page, 'half-ring')).target.status).toBe('partial-selection')
  await page.keyboard.press('Control+a')
  expect((await calculate(page, 'all-molecules')).target.status).toBe('multiple-selection')
  await selectBox(page, ring.atoms)
  const extra = (await points(page, [alcohol.atoms[0]]))[0]
  await page.keyboard.down('Shift')
  await page.mouse.click(extra.x, extra.y)
  await page.keyboard.up('Shift')
  expect((await calculate(page, 'ring-plus-one-alcohol-atom')).target.status).toBe('multiple-selection')
  await selectBox(page, ring.atoms)
  equalCalculation(await calculate(page, 'rectangle-benzene'), benzene)
  await selectBox(page, alcohol.atoms, true)
  equalCalculation(await calculate(page, 'lasso-ethanol'), ethanol)
})

test('07A3: deletion gaps, identical molecules, alignment and tab changes retain object identity', async () => {
  test.setTimeout(120_000)
  const page = await start()
  await load(page, 'CCO')
  const ethanol = await calculate(page, 'single-ethanol-reference')
  await load(page, 'C.CCO.CCO')
  const before = await components(page)
  const remove = before.find((part) => part.atoms.length === 1)!
  const duplicates = before.filter((part) => part.atoms.length === 3)
  await selectBox(page, remove.atoms)
  await page.keyboard.press('Delete')
  const ids = await page.evaluate(() => [...window.ketcher!.editor.struct().atoms.keys()])
  expect(ids).not.toContain(remove.atoms[0])
  expect(Math.min(...ids)).toBeGreaterThan(0)
  for (const part of duplicates) {
    await selectBox(page, part.atoms)
    const result = await calculate(page, `identical-${part.atoms[0]}`)
    equalCalculation(result, ethanol)
    if (result.target.status === 'ready') expect([...result.target.atomIds].sort()).toEqual([...part.atoms].sort())
  }
  await page.keyboard.press('Control+a')
  await page.getByRole('button', { name: '排布', exact: true }).click({ delay: 550 })
  await page.getByRole('button', { name: '水平居中', exact: true }).click()
  const aligned = await components(page)
  await page.evaluate((part) => window.ketcher!.editor.selection(part), aligned[0])
  equalCalculation(await calculate(page, 'after-alignment'), ethanol)
  const firstTab = page.locator('[data-testid^="document-tab-"][aria-selected="true"]')
  const firstId = await firstTab.getAttribute('data-testid')
  await page.getByTestId('new-document-tab').click()
  await expect(firstTab).not.toHaveAttribute('data-testid', firstId!)
  await waitForTabEditor(page, firstTab)
  await load(page, '[13CH3]CO')
  const labelled = await calculate(page, 'other-tab-fixed-isotope')
  expect(labelled.composition).toMatchObject({ kind: 'known', elements: { C: 1, H: 6, O: 1 }, fixedIsotopes: [{ element: 'C', massNumber: 13, count: 1 }] })
  const oldTab = page.getByTestId(firstId!)
  await oldTab.locator('.document-tab-name').click()
  await waitForTabEditor(page, oldTab)
  const restored = await components(page)
  await page.evaluate((part) => window.ketcher!.editor.selection(part), restored[0])
  const oldResult = await calculate(page, 'restored-tab')
  equalCalculation(oldResult, ethanol)
  expect(oldResult.target.origin.tabId).not.toBe(labelled.target.origin.tabId)
})

test('07A3: same-node components, fixed labels and whole-canvas semantic guards', async () => {
  test.setTimeout(120_000)
  const page = await start()
  await load(page, '[2H]O[13CH3]')
  const reference = await calculate(page, 'fixed-reference')
  await load(page, '[2H]O[13CH3].CCO')
  const parts = await components(page)
  const labelledIds = await page.evaluate(() => [...window.ketcher!.editor.struct().atoms.entries()]
    .filter(([, atom]) => atom.isotope).map(([id]) => id))
  const labelled = parts.find((part) => labelledIds.every((id) => part.atoms.includes(id)))!
  await page.evaluate((part) => window.ketcher!.editor.selection(part), labelled)
  equalCalculation(await calculate(page, 'fixed-subset'), reference)
  const merged = await page.evaluate(async () => {
    const doc = JSON.parse(await window.ketcher!.getKet())
    const nodes = doc.root.nodes.map((ref: { $ref: string }) => doc[ref.$ref])
    const atoms: unknown[] = [], bonds: { atoms: number[] }[] = []
    for (const node of nodes) {
      const offset = atoms.length
      atoms.push(...node.atoms)
      bonds.push(...node.bonds.map((bond: { atoms: number[] }) => ({ ...bond, atoms: bond.atoms.map((id) => id + offset) })))
    }
    return JSON.stringify({ ket_version: '2.0.0', root: { nodes: [{ $ref: 'mol0' }], connections: [], templates: [] }, mol0: { type: 'molecule', atoms, bonds } })
  })
  await load(page, merged)
  expect((await calculate(page, 'one-node-two-components')).target.status).toBe('selection-required')
  const current = await components(page)
  await page.evaluate((part) => window.ketcher!.editor.selection(part), current[0])
  equalCalculation(await calculate(page, 'one-node-fixed-subset'), reference)
  for (const smiles of ['CCO.*C', 'CCO>>CC=O']) {
    await load(page, smiles)
    const candidate = (await components(page))[0]
    await page.evaluate((part) => window.ketcher!.editor.selection(part), candidate)
    expect((await calculate(page, `guard-${smiles}`)).target.status).toBe('unsupported-composition')
  }
})

test('AC-023 request: single molecule raw selections and complete two-molecule targets', async () => {
  test.setTimeout(120_000)
  const page = await start()
  await load(page, 'c1ccccc1')
  const benzene = await requestProperties(page, 'request-benzene-alone')
  const ring = (await components(page))[0]
  const atom = (await points(page, [ring.atoms[0]]))[0]
  await page.mouse.click(atom.x, atom.y)
  expect(await page.evaluate(() => window.ketcher!.editor.selection()?.atoms)).toEqual([ring.atoms[0]])
  expect(await requestProperties(page, 'request-single-atom')).toMatchObject({ status: 'unavailable', reason: 'single-molecule-partial-selection' })
  const ids = await page.evaluate((id) => { const b = window.ketcher!.editor.struct().bonds.get(id)!; return [b.begin, b.end] }, ring.bonds[0])
  const ends = await points(page, ids)
  await page.mouse.click((ends[0].x + ends[1].x) / 2, (ends[0].y + ends[1].y) / 2)
  expect(await page.evaluate(() => window.ketcher!.editor.selection()?.bonds)).toEqual([ring.bonds[0]])
  expect(await requestProperties(page, 'request-single-bond')).toMatchObject({ status: 'unavailable', reason: 'single-molecule-partial-selection' })
  const positions = await points(page, ring.atoms)
  const middle = (Math.min(...positions.map((p) => p.x)) + Math.max(...positions.map((p) => p.x))) / 2
  await selectBox(page, ring.atoms.filter((_, i) => positions[i].x < middle - 1))
  expect(await requestProperties(page, 'request-half-ring')).toMatchObject({ status: 'unavailable', reason: 'single-molecule-partial-selection' })
  await page.keyboard.press('Escape')
  await page.mouse.click(Math.max(...positions.map((p) => p.x)) + 60, Math.min(...positions.map((p) => p.y)) - 60)
  expect(await page.evaluate(() => window.ketcher!.editor.selection())).toBeNull()
  sameProperties(await requestProperties(page, 'request-clear-selection'), benzene)
  await selectBox(page, ring.atoms)
  sameProperties(await requestProperties(page, 'request-complete-ring'), benzene)
  await load(page, 'CCO')
  const ethanol = await requestProperties(page, 'request-ethanol-alone')
  await load(page, 'c1ccccc1.CCO')
  expect(await requestProperties(page, 'request-pair-none')).toMatchObject({ status: 'unavailable', reason: 'molecule-selection-required' })
  const pair = await components(page)
  const benzenePart = pair.find((p) => p.atoms.length === 6)!
  const ethanolPart = pair.find((p) => p.atoms.length === 3)!
  const point = (await points(page, [benzenePart.atoms[0]]))[0]
  await page.mouse.click(point.x, point.y)
  expect(await requestProperties(page, 'request-pair-partial')).toMatchObject({ status: 'unavailable', reason: 'molecule-selection-required' })
  await page.keyboard.press('Control+a')
  expect(await requestProperties(page, 'request-pair-cross')).toMatchObject({ status: 'unavailable', reason: 'multiple-molecules-selected' })
  await selectBox(page, benzenePart.atoms)
  sameProperties(await requestProperties(page, 'request-pair-benzene'), benzene)
  await selectBox(page, ethanolPart.atoms, true)
  sameProperties(await requestProperties(page, 'request-pair-ethanol'), ethanol)
})

test('AC-024 request: endpoint edit, presentation, saved state and undo redo stay independent', async () => {
  test.setTimeout(120_000)
  const { app, page } = await launchApp()
  await page.evaluate((code) => { (0, eval)(code) }, bundle)
  await load(page, 'CCO')
  const saved = test.info().outputPath('request-readonly.mold')
  const downloading = app ? undefined : page.waitForEvent('download')
  if (app) await mockSaveDialog(app, saved, 'mold')
  await saveThroughToolbar(page)
  if (!app) {
    const dialog = page.getByRole('dialog', { name: '保存文件' })
    await dialog.locator('input[name="filename"]').fill('request-readonly.mold')
    await dialog.getByRole('button', { name: '下载', exact: true }).click()
    await (await downloading!).saveAs(saved)
    // Web downloads a copy (F-090). Reopen that copy to start from a real clean baseline.
    await expect(page.getByTestId('document-state')).toHaveText('有未保存更改')
    const choosing = page.waitForEvent('filechooser')
    await page.locator('.open-document-button').click()
    await (await choosing).setFiles(saved)
    const copy = page.getByRole('tab', { name: /request-readonly/ })
    await waitForTabEditor(page, copy)
    await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(3)
  }
  await expect(page.getByTestId('document-state')).toHaveText('文档已保存')
  const ethanol = await requestProperties(page, 'request-saved-ethanol')
  await page.evaluate(() => {
    const editor = window.ketcher!.editor
    const id = [...editor.struct().atoms.entries()].find(([, atom]) => atom.label === 'O')![0]
    window.isotopeProbe.changeAtomToNitrogen(editor, id)
  })
  await expect(page.getByTestId('document-state')).toHaveText('有未保存更改')
  const amine = await requestProperties(page, 'request-edited-amine')
  expect(amine.status).toBe('ready')
  if (amine.status !== 'ready' || ethanol.status !== 'ready') throw new Error('Expected valid properties')
  expect(amine.properties.gross.replace(/\s/g, '')).toBe('C2H7N')
  expect(amine.properties['molecular-weight']).not.toEqual(ethanol.properties['molecular-weight'])
  expect(amine.distribution).not.toEqual(ethanol.distribution)
  await page.locator('.command-zones').getByRole('button', { name: /^撤销/ }).click()
  await expect(page.getByTestId('document-state')).toHaveText('文档已保存')
  sameProperties(await requestProperties(page, 'request-undo-to-saved'), ethanol)
  await page.locator('.command-zones').getByRole('button', { name: /^重做/ }).click()
  await expect(page.getByTestId('document-state')).toHaveText('有未保存更改')
  sameProperties(await requestProperties(page, 'request-redo-after-calculation'), amine)
  const nitrogen = await page.evaluate(() => [...window.ketcher!.editor.struct().atoms.entries()].find(([, atom]) => atom.label === 'N')![0])
  await page.evaluate((id) => window.ketcher!.editor.selection({ atoms: [id] }), nitrogen)
  await page.getByRole('button', { name: '颜色', exact: true }).click()
  await page.getByRole('textbox', { name: '颜色十六进制' }).fill('#FF0000')
  await page.getByRole('button', { name: '应用颜色', exact: true }).click()
  await expect(page.locator(`[data-ketcher-editor]:visible [data-atom-id="${nitrogen}"]`)).toHaveCSS('fill', 'rgb(255, 0, 0)')
  await page.evaluate(() => window.ketcher!.editor.selection(null))
  sameProperties(await requestProperties(page, 'request-appearance-only'), amine)
})

test('AC-024 request: unavailable distributions retain reliable basic properties', async () => {
  test.setTimeout(120_000)
  const page = await start()
  for (const [smiles, reason] of [['[Xe]', 'missing-isotope-data'], ['[NH4+]', 'non-neutral'], ['C'.repeat(100) + 'O'.repeat(20), 'limit-exceeded']]) {
    await load(page, smiles)
    const result = await requestProperties(page, `request-distribution-${reason}`)
    expect(result.status).toBe('ready')
    if (result.status !== 'ready') throw new Error('Expected reliable basic properties')
    expect(result.properties.gross.length).toBeGreaterThan(0)
    expect(Number(result.properties['molecular-weight'])).toBeGreaterThan(0)
    expect(Number(result.properties['monoisotopic-mass'])).toBeGreaterThan(0)
    expect(result.properties['mass-composition'].length).toBeGreaterThan(0)
    expect(result.distribution).toEqual({ status: 'unavailable', reason })
  }
})

test('AC-023 request: real selection events discard delayed success and failure', async () => {
  const page = await start()
  await load(page, 'c1ccccc1.CCO')
  const pair = await components(page)
  const evidence = await page.evaluate(async (parts) => {
    const k = window.ketcher!
    const ring = parts.find((p) => p.atoms.length === 6)!
    const alcohol = parts.find((p) => p.atoms.length === 3)!
    const runs = []
    for (const fail of [false, true]) {
      k.editor.selection(ring)
      const before = { ket: await k.getKet(), ptr: k.editor.historyPtr, length: k.editor.historyStack.length, title: document.title }
      let resolve!: (value: Awaited<ReturnType<typeof k.structService.calculate>>) => void
      let reject!: (error: Error) => void
      const gate = new Promise<Awaited<ReturnType<typeof k.structService.calculate>>>((yes, no) => { resolve = yes; reject = no })
      let captured: Parameters<typeof k.structService.calculate> | undefined
      const service = new Proxy(k.structService, { get(actual, key) {
        if (key === 'calculate') return (...args: Parameters<typeof actual.calculate>) => {
          if (!captured) { captured = args; return gate }
          return actual.calculate(...args)
        }
        const value = Reflect.get(actual, key)
        return typeof value === 'function' ? value.bind(actual) : value
      } })
      const states: Runtime.ChemicalPropertiesState[] = []
      const context = { tabId: 'real-editor-A', documentId: 'probe-A', revision: k.editor.historyPtr,
        session: {}, signal: new AbortController().signal, ketcher: { editor: k.editor, structService: service } }
      const controller = window.isotopeProbe.createChemicalPropertiesRequest({ readCurrent: () => context,
        subscribeInvalidation: () => () => {}, onState: (state) => states.push(state) })
      const first = controller.request()
      k.editor.selection(alcohol)
      const afterSelection = states.at(-1)
      const second = await controller.request()
      const latest = states.at(-1)!
      const count = states.length
      if (fail) reject(new Error('PRIVATE engine failure must never appear'))
      else resolve(await k.structService.calculate(...captured!))
      const old = await first
      const afterOld = [...states]
      const selection = JSON.stringify(k.editor.selection())
      k.editor.selection(ring)
      const cleared = states.at(-1)
      controller.dispose()
      runs.push({ fail, before, after: { ket: await k.getKet(), ptr: k.editor.historyPtr, length: k.editor.historyStack.length, title: document.title },
        afterSelection, second, latest, count, old, afterOld, selection, cleared })
    }
    return runs
  }, pair)
  for (const run of evidence) {
    expect(run.after).toEqual(run.before)
    expect(run.afterSelection).toMatchObject({ status: 'idle', reason: 'source-changed' })
    expect(run.second.status).toBe('committed')
    expect(run.old.status).toBe('discarded')
    expect(run.afterOld).toHaveLength(run.count)
    expect(run.latest.status).toBe('ready')
    if (run.latest.status === 'ready') expect(run.latest.properties.gross.replace(/\s/g, '')).toBe('C2H6O')
    expect(run.cleared).toMatchObject({ status: 'idle', reason: 'source-changed' })
    expect(JSON.stringify(run.afterOld)).not.toContain('PRIVATE')
  }
  await test.info().attach('request-delayed-outcomes', { body: JSON.stringify(evidence, null, 2), contentType: 'application/json' })
})

test('07A2: fixed labels distinguish import loss from detectable hydrogen-conversion loss', async () => {
  const page = await start()
  const evidence = await page.evaluate(async () => {
    const k = window.ketcher!
    const results = []
    for (const smiles of ['[13CH3]CO', '[2H]OC', '[1H]OC', 'explicit-H1-KET']) {
      const converted = await k.structService.convert({ struct: smiles === 'explicit-H1-KET' ? '[1H]OC' : smiles, output_format: window.isotopeProbe.ketFormat })
      let input = smiles
      if (smiles === 'explicit-H1-KET') {
        const doc = JSON.parse(converted.struct)
        doc.mol0.atoms.find((atom: { label: string }) => atom.label === 'H').isotope = 1
        input = JSON.stringify(doc)
      }
      await k.setMolecule(input)
      const ket = await k.getKet()
      const selection = JSON.stringify(k.editor.selection())
      const ptr = k.editor.historyPtr
      const conversions: string[] = []
      const composition = await window.isotopeProbe.getIsotopeComposition(ket, {
        check: (...args) => k.structService.check(...args),
        calculate: (...args) => k.structService.calculate(...args),
        toggleExplicitHydrogens: async (...args) => {
          const result = await k.structService.toggleExplicitHydrogens(...args)
          conversions.push(result.struct)
          return result
        },
      })
      results.push({ smiles, input, converted: converted.struct, ket, composition, conversions,
        distribution: window.isotopeProbe.calculateIsotopeDistribution(composition),
        unchanged: ket === await k.getKet() && selection === JSON.stringify(k.editor.selection()) && ptr === k.editor.historyPtr })
    }
    return results
  })
  await test.info().attach('fixed-label-import-and-conversion', { body: JSON.stringify(evidence, null, 2), contentType: 'application/json' })
  expect(evidence.every((sample) => sample.unchanged)).toBe(true)
  expect(evidence[0].composition).toMatchObject({ kind: 'known', fixedIsotopes: [{ element: 'C', massNumber: 13, count: 1 }] })
  expect(evidence[1].composition).toMatchObject({ kind: 'known', fixedIsotopes: [{ element: 'H', massNumber: 2, count: 1 }] })
  expect(evidence[2].composition).toMatchObject({ kind: 'known', elements: { C: 1, H: 4, O: 1 }, fixedIsotopes: [] })
  expect(evidence[3].composition).toMatchObject({ kind: 'unknown', reason: 'composition-mismatch' })
  expect(evidence[3].distribution.status).toBe('unknown-composition')
})
