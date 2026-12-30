import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
type Ketcher = NonNullable<Window['ketcher']>
import { selectEnglishForNextLaunch, closeApps, launchApp, mockSaveDialog, saveThroughToolbar, waitForTabEditor, continueFromSavedCopy } from './helpers'
import { chemicalPropertiesText } from '../../packages/core/src/components/dialogs/chemicalPropertiesText'

type Locale = 'zh-CN' | 'en'
type Calculation = Awaited<ReturnType<Ketcher['structService']['calculate']>>
declare global {
  interface Window {
    propertiesEntryProbe: {
      inputs: { ket: string; properties: readonly string[]; result?: Calculation; durationMs?: number }[]
      hold: boolean
      settled: number
    }
    pausePropertiesEntry(): Promise<boolean>
  }
}

test.afterEach(closeApps)

async function start(locale: Locale = 'zh-CN') {
  let launched = await launchApp()
  if (locale === 'en') {
    await selectEnglishForNextLaunch(launched.page)
    if (launched.app) {
      await closeApps()
      launched = await launchApp()
    } else {
      await launched.page.reload()
      await waitForTabEditor(launched.page, launched.page.locator('.document-tab[aria-selected="true"]'))
    }
    await expect(launched.page.locator('html')).toHaveAttribute('lang', 'en')
  }
  return launched
}

async function load(page: Page, smiles: string) {
  await page.evaluate((value) => window.ketcher!.setMolecule(value), smiles)
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await page.evaluate(() => window.ketcher!.editor.selection(null))
}

async function snapshot(page: Page) {
  return page.evaluate(async () => {
    const k = window.ketcher!
    return { ket: await k.getKet(), selection: JSON.stringify(k.editor.selection()),
      history: { pointer: k.editor.historyPtr, length: k.editor.historyStack.length },
      title: document.title, saved: document.querySelector('[data-testid="document-state"]')?.textContent,
      tabs: [...document.querySelectorAll('.document-tab')].map(tab => ({ text: tab.textContent, active: tab.getAttribute('aria-selected') })) }
  })
}

async function open(page: Page, locale: Locale, menu = false) {
  const commandName = locale === 'en' ? 'Basic properties' : '基本属性'
  if (menu) {
    await page.locator('.menu-hamburger').click()
    await page.locator('.menu-primary').getByRole('button', { name: locale === 'en' ? 'Analysis' : '分析', exact: false }).click()
    await expect(page.locator('.full-menu-popup')).toContainText(commandName)
    await page.locator('.full-menu-popup [data-command-id="structure.compute"]').click()
  } else await page.getByRole('button', { name: commandName, exact: true }).click()
  // 结果窗标题跟随统一命令名「基本属性」（AC-023）；窗内分组标题仍由 chemicalPropertiesText 维护，T04 统一。
  const dialog = page.getByRole('dialog', { name: commandName, exact: true })
  await expect(dialog).toBeVisible()
  return dialog
}

async function readResult(page: Page, timeout = 5000) {
  const result = page.locator('.chemical-properties-result')
  await expect(result.locator('.chemical-properties-result__basic tr')).toHaveCount(4, { timeout })
  return result.evaluate(element => ({
    basic: [...element.querySelectorAll('.chemical-properties-result__basic td')].map(cell => cell.textContent),
    peaks: [...element.querySelectorAll('.chemical-properties-result__peaks tbody tr')].map(row => [...row.querySelectorAll('td')].map(cell => cell.title)),
    sticks: [...element.querySelectorAll('.chemical-properties-result__stick')].map(line => line.textContent),
  }))
}

async function instrument(page: Page) {
  await page.evaluate(() => {
    const service = window.ketcher!.structService
    const calculate = service.calculate.bind(service)
    window.propertiesEntryProbe = { inputs: [], hold: false, settled: 0 }
    service.calculate = async request => {
      const probe = window.propertiesEntryProbe
      const record: (typeof probe.inputs)[number] = { ket: request.struct, properties: request.properties ?? [] }
      probe.inputs.push(record)
      const hold = probe.hold && request.properties?.includes('mass-composition')
      if (hold) probe.hold = false
      const started = performance.now()
      const result = await calculate(request)
      record.result = result
      record.durationMs = performance.now() - started
      if (hold) {
        const fail = await window.pausePropertiesEntry()
        probe.settled += 1
        if (fail) throw new Error('INTERNAL_ENGINE_SECRET: stale engine failure')
      }
      return result
    }
  })
}

async function components(page: Page) {
  return page.evaluate(() => {
    const struct = window.ketcher!.editor.struct()
    const remaining = new Set(struct.atoms.keys())
    const groups: { atoms: number[]; bonds: number[] }[] = []
    while (remaining.size) {
      const atoms = new Set([remaining.values().next().value!])
      const queue = [...atoms]
      remaining.delete(queue[0])
      while (queue.length) {
        const id = queue.pop()!
        for (const bond of struct.bonds.values()) {
          const other = bond.begin === id ? bond.end : bond.end === id ? bond.begin : undefined
          if (other !== undefined && remaining.delete(other)) { atoms.add(other); queue.push(other) }
        }
      }
      groups.push({ atoms: [...atoms], bonds: [...struct.bonds.entries()].filter(([, bond]) => atoms.has(bond.begin) && atoms.has(bond.end)).map(([id]) => id) })
    }
    return groups
  })
}

async function attach(name: string, value: unknown) {
  await test.info().attach(name, { body: JSON.stringify(value, null, 2), contentType: 'application/json' })
}

for (const locale of ['zh-CN', 'en'] as const) {
  const text = chemicalPropertiesText[locale]
  test(`07B-2b: ${locale} real toolbar, full menu and native menu`, async () => {
    const { page, app } = await start(locale)
    await page.locator('.left-tool-panel').getByTestId('mold-template-lib').click()
    await page.getByTestId('template-search').fill('benzene')
    const template = page.getByTestId('template-select-official-218-benzene')
    await template.click()
    await expect(template).toHaveAttribute('data-template-selected', 'true')
    await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').click({ position: { x: 760, y: 520 } })
    await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(6)
    await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
    await page.evaluate(() => window.ketcher!.editor.selection(null))
    const commandName = locale === 'en' ? 'Basic properties' : '基本属性'
    const before = await snapshot(page)
    const trigger = page.getByRole('button', { name: commandName, exact: true })
    await expect(trigger).toBeVisible({ timeout: 3000 })
    await trigger.hover()
    await expect(trigger).toHaveAttribute('title', commandName)
    await instrument(page)
    const dialog = await open(page, locale)
    const result = await readResult(page)
    expect(result.basic[0]?.replace(/\s/g, '')).toBe('C6H6')
    expect(Number.parseFloat(result.peaks[0][0])).toBeCloseTo(78.04695019338, 9)
    expect(result.peaks[0][1]).toBe('100%')
    expect(result.sticks.length).toBe(result.peaks.length)
    const inputs = await page.evaluate(() => window.propertiesEntryProbe.inputs)
    expect(inputs).toHaveLength(2)
    expect(inputs[0].ket).toBe(inputs[1].ket)
    expect(result.basic).toEqual([inputs[0].result!.gross, `${inputs[0].result!['monoisotopic-mass']} g/mol`, `${inputs[0].result!['molecular-weight']} g/mol`, String(inputs[0].result!['mass-composition']).replace(/([A-Z][a-z]?\s+)(\d+(?:\.\d+)?)(?:\s*%)?/g, '$1$2%')])
    expect(await snapshot(page)).toEqual(before)
    await page.screenshot({ path: test.info().outputPath(`benzene-${locale}.png`) })
    await page.keyboard.press('Escape')
    await expect(dialog).not.toBeVisible()
    await expect(trigger).toBeFocused()
    await open(page, locale, true)
    expect(await readResult(page)).toEqual(result)
    await page.keyboard.press('Escape')
    await expect(page.locator('.menu-hamburger')).toBeFocused()
    if (app) {
      const native = await app.evaluate(({ Menu, BrowserWindow }) => {
        const item = Menu.getApplicationMenu()?.getMenuItemById('structure.compute')
        if (!item) throw new Error('Missing native properties command')
        item.click(item, BrowserWindow.getAllWindows()[0], {})
        return { id: item.id, label: item.label }
      })
      expect(native).toEqual({ id: 'structure.compute', label: commandName })
      expect(await readResult(page)).toEqual(result)
      await page.keyboard.press('Escape')
    }
    expect(await snapshot(page)).toEqual(before)
    await attach(`template-benzene-${locale}`, { before, inputs, result, after: await snapshot(page), nativeMenu: app ? 'native MenuItem.click dispatch' : 'not applicable' })
  })

  test(`07B-2b: ${locale} real menu selection matrix preserves raw selection`, async () => {
    const { page } = await start(locale)
    await instrument(page)
    const valid = async (name: string) => {
      const before = await snapshot(page)
      await page.evaluate(() => { window.propertiesEntryProbe.inputs = [] })
      await open(page, locale, true)
      const result = await readResult(page)
      const inputs = await page.evaluate(() => window.propertiesEntryProbe.inputs)
      expect(inputs).toHaveLength(2)
      expect(inputs[0].ket).toBe(inputs[1].ket)
      expect(await snapshot(page)).toEqual(before)
      await attach(name, { before, result, inputs, after: await snapshot(page) })
      await page.keyboard.press('Escape')
      return result
    }
    const unavailable = async (name: string, reason: keyof typeof text.unavailable) => {
      const before = await snapshot(page)
      await page.evaluate(() => { window.propertiesEntryProbe.inputs = [] })
      await open(page, locale, true)
      await expect(page.locator('.chemical-properties-result [role="status"]')).toHaveText(text.unavailable[reason])
      await expect(page.locator('.chemical-properties-result table, .chemical-properties-result svg')).toHaveCount(0)
      expect(await page.evaluate(() => window.propertiesEntryProbe.inputs)).toEqual([])
      expect(await snapshot(page)).toEqual(before)
      await attach(name, { before, reason, after: await snapshot(page) })
      await page.screenshot({ path: test.info().outputPath(`${name}-${locale}.png`) })
      await page.keyboard.press('Escape')
    }
    await load(page, 'c1ccccc1')
    const benzene = await valid('single-none')
    await page.evaluate(() => window.ketcher!.editor.selection('all'))
    expect(await valid('single-full')).toEqual(benzene)
    const [single] = await components(page)
    await page.evaluate(id => window.ketcher!.editor.selection({ atoms: [id] }), single.atoms[0])
    await unavailable('single-atom', 'single-molecule-partial-selection')
    await page.evaluate(id => window.ketcher!.editor.selection({ bonds: [id] }), single.bonds[0])
    await unavailable('single-bond', 'single-molecule-partial-selection')
    await load(page, 'CCO')
    const ethanol = await valid('ethanol-alone')
    await load(page, 'c1ccccc1.CCO')
    const groups = await components(page)
    const ring = groups.find(group => group.atoms.length === 6)!
    const chain = groups.find(group => group.atoms.length === 3)!
    await unavailable('multiple-none', 'molecule-selection-required')
    await page.evaluate(id => window.ketcher!.editor.selection({ atoms: [id] }), ring.atoms[0])
    await unavailable('multiple-partial', 'molecule-selection-required')
    await page.evaluate(() => window.ketcher!.editor.selection('all'))
    await unavailable('multiple-all', 'multiple-molecules-selected')
    await page.evaluate(({ ring, chain }) => window.ketcher!.editor.selection({ atoms: [...ring.atoms, chain.atoms[0]], bonds: ring.bonds }), { ring, chain })
    await unavailable('multiple-cross', 'multiple-molecules-selected')
    await page.evaluate(selection => window.ketcher!.editor.selection(selection), ring)
    expect(await valid('multiple-complete-benzene')).toEqual(benzene)
    await page.evaluate(selection => window.ketcher!.editor.selection(selection), chain)
    expect(await valid('multiple-complete-ethanol')).toEqual(ethanol)
    await load(page, '')
    await unavailable('empty', 'empty-structure')
  })

  test(`07B-2b: ${locale} unavailable distributions keep four reliable properties`, async () => {
    const { page } = await start(locale)
    await instrument(page)
    for (const [smiles, reason] of [['[Xe]', 'missing-isotope-data'], ['[NH4+]', 'non-neutral'], ['C'.repeat(100) + 'O'.repeat(20), 'limit-exceeded']] as const) {
      await load(page, smiles)
      await page.evaluate(() => { window.propertiesEntryProbe.inputs = [] })
      const before = await snapshot(page)
      await attach(`before-${reason}`, { smiles, before })
      const dialog = await open(page, locale, true)
      const result = await readResult(page, reason === 'limit-exceeded' ? 15000 : 5000)
      expect(result.basic.every(value => value && value !== '—')).toBe(true)
      await expect(dialog.getByRole('status')).toContainText(text.distributionReasons[reason])
      await expect(dialog.locator('svg, .chemical-properties-result__peaks')).toHaveCount(0)
      expect(await snapshot(page)).toEqual(before)
      await attach(reason, { before, result, inputs: await page.evaluate(() => window.propertiesEntryProbe.inputs), after: await snapshot(page) })
      await page.screenshot({ path: test.info().outputPath(`${reason}-${locale}.png`) })
      await page.keyboard.press('Escape')
    }
  })

  test(`07B-2b: ${locale} actual narrow dialog scroll and keyboard focus`, async () => {
    const { page } = await start(locale)
    await load(page, 'C'.repeat(30))
    await page.setViewportSize({ width: 620, height: 720 })
    const before = await snapshot(page)
    const dialog = await open(page, locale, true)
    await readResult(page)
    await page.screenshot({ path: test.info().outputPath(`narrow-start-${locale}.png`) })
    const first = dialog.getByTestId('close-window-button')
    const last = dialog.locator('footer button')
    await expect(first).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(last).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(first).toBeFocused()
    await page.keyboard.press('Tab')
    const chart = dialog.getByRole('region', { name: text.scrollChart })
    await expect(chart).toBeFocused()
    await expect.poll(() => chart.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true)
    await page.keyboard.press('ArrowRight')
    await expect.poll(() => chart.evaluate(element => element.scrollLeft)).toBeGreaterThan(0)
    await page.screenshot({ path: test.info().outputPath(`narrow-chart-${locale}.png`) })
    await page.keyboard.press('Tab')
    const table = dialog.getByRole('region', { name: text.scrollTable })
    await expect(table).toBeFocused()
    await expect.poll(() => table.evaluate(element => element.scrollHeight === element.clientHeight)).toBe(true)
    const body = dialog.locator('.chemical-properties-dialog__body')
    await body.focus()
    await page.keyboard.press('PageDown')
    await expect.poll(() => body.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
    await page.keyboard.press('End')
    await page.keyboard.press('Control+Z')
    await page.keyboard.press('Delete')
    expect(await snapshot(page)).toEqual(before)
    await page.screenshot({ path: test.info().outputPath(`narrow-scroll-${locale}.png`) })
    await attach(`scroll-${locale}`, await dialog.evaluate(element => [...element.querySelectorAll('[role="region"]')].map(region => ({ name: region.getAttribute('aria-label'), left: region.scrollLeft, top: region.scrollTop, width: region.clientWidth, scrollWidth: region.scrollWidth, height: region.clientHeight, scrollHeight: region.scrollHeight }))))
    await page.keyboard.press('Escape')
    await expect(page.locator('.menu-hamburger')).toBeFocused()
    await page.setViewportSize({ width: 1440, height: 900 })
    await load(page, 'CCO')
    await open(page, locale)
    expect((await readResult(page)).basic[0]?.replace(/\s/g, '')).toBe('C2H6O')
    await page.screenshot({ path: test.info().outputPath(`replacement-ethanol-${locale}.png`) })
  })
}

test('07B-2b: real request close reopen, selection, structure and late failure isolation', async () => {
  const { page } = await start()
  await load(page, 'CCO')
  await instrument(page)
  const gates: ((fail: boolean) => void)[] = []
  await page.exposeFunction('pausePropertiesEntry', () => new Promise<boolean>(resolve => gates.push(resolve)))
  const begin = async () => {
    const count = gates.length
    await page.evaluate(() => { window.propertiesEntryProbe.hold = true })
    await open(page, 'zh-CN')
    await expect(page.locator('.chemical-properties-result [role="status"]')).toContainText('正在计算基本属性')
    await expect(page.locator('.chemical-properties-result table, .chemical-properties-result svg')).toHaveCount(0)
    await expect.poll(() => gates.length).toBe(count + 1)
  }
  await begin()
  await page.keyboard.press('Escape')
  await load(page, 'c1ccccc1')
  await open(page, 'zh-CN')
  const benzene = await readResult(page)
  gates[0](true)
  await expect.poll(() => page.evaluate(() => window.propertiesEntryProbe.settled)).toBe(1)
  expect(await readResult(page)).toEqual(benzene)
  await expect(page.locator('body')).not.toContainText('INTERNAL_ENGINE_SECRET')
  await page.keyboard.press('Tab')
  await expect(page.getByRole('region', { name: chemicalPropertiesText['zh-CN'].scrollChart })).toBeFocused()
  await page.evaluate(() => window.ketcher!.editor.selection({ atoms: [0] }))
  await expect(page.locator('.chemical-properties-result [role="status"]')).toHaveText(chemicalPropertiesText['zh-CN'].idle['source-changed'])
  await expect(page.getByTestId('close-window-button')).toBeFocused()
  await expect(page.locator('.chemical-properties-result table, .chemical-properties-result svg')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.evaluate(() => window.ketcher!.editor.selection(null))
  await begin()
  await page.evaluate(() => window.ketcher!.setMolecule('CCN'))
  await expect(page.locator('.chemical-properties-result [role="status"]')).toHaveText(chemicalPropertiesText['zh-CN'].idle['source-changed'])
  gates[1](false)
  await expect.poll(() => page.evaluate(() => window.propertiesEntryProbe.settled)).toBe(2)
  await expect(page.locator('.chemical-properties-result table')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.evaluate(() => window.ketcher!.editor.selection(null))
  await open(page, 'zh-CN')
  expect((await readResult(page)).basic[0]?.replace(/\s/g, '')).toBe('C2H7N')
  await page.keyboard.press('Escape')
  await load(page, 'c1ccccc1.CCO')
  const groups = await components(page)
  const ring = groups.find(group => group.atoms.length === 6)!
  const chain = groups.find(group => group.atoms.length === 3)!
  await page.evaluate(selection => window.ketcher!.editor.selection(selection), ring)
  await begin()
  await page.evaluate(selection => window.ketcher!.editor.selection(selection), chain)
  await expect(page.locator('.chemical-properties-result [role="status"]')).toHaveText(chemicalPropertiesText['zh-CN'].idle['source-changed'])
  await page.keyboard.press('Escape')
  await open(page, 'zh-CN')
  const ethanol = await readResult(page)
  expect(ethanol.basic[0]?.replace(/\s/g, '')).toBe('C2H6O')
  gates[2](false)
  await expect.poll(() => page.evaluate(() => window.propertiesEntryProbe.settled)).toBe(3)
  expect(await readResult(page)).toEqual(ethanol)
  await page.keyboard.press('Escape')
  await begin()
  gates[3](true)
  await expect(page.locator('.chemical-properties-result [role="status"]')).toHaveText(chemicalPropertiesText['zh-CN'].unavailable['properties-unavailable'])
  await expect(page.locator('body')).not.toContainText('INTERNAL_ENGINE_SECRET')
  await expect(page.locator('.chemical-properties-result table, .chemical-properties-result svg')).toHaveCount(0)
  await attach('actual-service-delayed-requests', await page.evaluate(() => window.propertiesEntryProbe))
})

test('07B-2b: actual tab notifications A B A preserve saved file and background star', async () => {
  const { page, app } = await start()
  await load(page, 'CCO')
  const saved = test.info().outputPath('entry-readonly.mold')
  const downloading = app ? undefined : page.waitForEvent('download')
  if (app) await mockSaveDialog(app, saved, 'mold')
  await saveThroughToolbar(page)
  if (!app) {
    const save = page.getByRole('dialog', { name: '保存文件' })
    await save.locator('input[name="filename"]').fill('entry-readonly.mold')
    await save.getByRole('button', { name: '下载', exact: true }).click()
    await (await downloading!).saveAs(saved)
  }
  await continueFromSavedCopy(page, saved)
  await expect(page.getByTestId('document-state')).toHaveText('文档已保存')
  const hash = createHash('sha256').update(await readFile(saved)).digest('hex')
  await page.getByTestId('new-document-tab').click()
  await expect(page.locator('.document-tab')).toHaveCount(2)
  const tabs = page.locator('.document-tab')
  const tabB = tabs.nth(1)
  const tabA = tabs.nth(0)
  await waitForTabEditor(page, tabB)
  expect(await page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(0)
  await load(page, 'c1ccccc1')
  expect(await page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(6)
  await expect(tabB).toContainText('*')
  const b = await snapshot(page)
  await tabA.click()
  await waitForTabEditor(page, tabA)
  expect(await page.evaluate(() => [...window.ketcher!.editor.struct().atoms.values()].map(atom => atom.label).sort())).toEqual(['C', 'C', 'O'])
  await page.evaluate(() => window.ketcher!.editor.selection('all'))
  const a = await snapshot(page)
  await attach('tab-fixtures-before-properties', { a, b, originalFileSha256: hash })
  await instrument(page)
  let release!: (fail: boolean) => void
  let started = false
  await page.exposeFunction('pausePropertiesEntry', () => new Promise<boolean>(resolve => { release = resolve; started = true }))
  await page.evaluate(() => { window.propertiesEntryProbe.hold = true })
  await open(page, 'zh-CN', true)
  await expect.poll(() => started).toBe(true)
  await tabB.locator('.document-tab-name').evaluate(element => (element as HTMLElement).click())
  await waitForTabEditor(page, tabB)
  await expect(page.locator('.chemical-properties-result [role="status"]')).toHaveText(chemicalPropertiesText['zh-CN'].idle['source-changed'])
  expect((await snapshot(page)).selection).toEqual(b.selection)
  await tabA.locator('.document-tab-name').evaluate(element => (element as HTMLElement).click())
  await waitForTabEditor(page, tabA)
  release(true)
  await expect.poll(() => page.evaluate(() => window.propertiesEntryProbe.settled)).toBe(1)
  await expect(page.locator('.chemical-properties-result [role="status"]')).toHaveText(chemicalPropertiesText['zh-CN'].idle['source-changed'])
  await expect(page.locator('.chemical-properties-result table, .chemical-properties-result svg')).toHaveCount(0)
  await page.keyboard.press('Escape')
  expect(await snapshot(page)).toEqual(a)
  await open(page, 'zh-CN', true)
  expect((await readResult(page)).basic[0]?.replace(/\s/g, '')).toBe('C2H6O')
  await page.keyboard.press('Escape')
  expect(createHash('sha256').update(await readFile(saved)).digest('hex')).toBe(hash)
  expect(await snapshot(page)).toEqual(a)
  await attach('tab-lifetime', { a, b, after: await snapshot(page), originalFileSha256: hash, transition: 'DOM click dispatched to actual tab buttons behind modal; not pointer interaction' })
  started = false
  await page.evaluate(() => { window.propertiesEntryProbe.hold = true })
  await open(page, 'zh-CN', true)
  await expect.poll(() => started).toBe(true)
  await tabA.locator('.document-tab-close').evaluate(element => (element as HTMLElement).click())
  await expect(tabs).toHaveCount(1)
  await expect(tabs.first()).toHaveAttribute('aria-selected', 'true')
  release(false)
  await expect(page.locator('.chemical-properties-result [role="status"]')).toHaveText(chemicalPropertiesText['zh-CN'].idle['source-changed'])
  await expect(page.locator('.chemical-properties-result table, .chemical-properties-result svg')).toHaveCount(0)
  expect((await snapshot(page)).selection).toEqual(b.selection)
  expect(createHash('sha256').update(await readFile(saved)).digest('hex')).toBe(hash)
  await attach('closed-source-tab', { after: await snapshot(page), originalFileSha256: hash })
})

test('07B-2b: modal Delete preserves selected bracket and responsive focus restoration', async () => {
  const { page } = await start()
  await load(page, 'CCO')
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const box = (await canvas.boundingBox())!
  await page.locator('.left-tool-panel').getByTestId('mold-bracket-square').click()
  await page.mouse.move(box.x + 300, box.y + 200)
  await page.mouse.down()
  await page.mouse.move(box.x + 380, box.y + 300, { steps: 5 })
  await page.mouse.up()
  await expect(page.locator('.bracket-path.selected')).toHaveCount(2)
  const bracket = await page.locator('[data-bracket-id]').evaluateAll(elements => elements.map(element => element.outerHTML))
  const before = await snapshot(page)
  const trigger = page.locator('[data-toolbar-trigger="structure.compute"]')
  await open(page, 'zh-CN')
  await readResult(page)
  await page.keyboard.press('Delete')
  expect(await page.locator('[data-bracket-id]').evaluateAll(elements => elements.map(element => element.outerHTML))).toEqual(bracket)
  expect(await snapshot(page)).toEqual(before)
  for (const width of [620, 420, 320]) {
    await page.setViewportSize({ width, height: 720 })
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
    if (await trigger.isDisabled()) break
  }
  const collapsed = await trigger.isDisabled()
  await attach('responsive-trigger', { collapsed, viewport: page.viewportSize() })
  await page.screenshot({ path: test.info().outputPath('narrow-responsive-trigger.png') })
  await page.keyboard.press('Escape')
  await expect(collapsed ? page.locator('.menu-hamburger') : trigger).toBeFocused()
  expect(await snapshot(page)).toEqual(before)
})
test('F-049 同图另一分子带自由基时只计算完整选中的苯', async () => {
  const { page } = await start()
  await load(page, 'CCCC.C1=CC=CC=C1.O')
  await page.getByTestId('mold-radical').click()
  const point = await page.evaluate(() => {
    const editor = window.ketcher!.editor
    const { clientArea, options, viewBox } = editor.render
    const a = editor.struct().atoms.get(1)!
    const rect = clientArea.getBoundingClientRect()
    return { x: rect.x + (a.pp.x * options.microModeScale - viewBox.minX) * options.zoom,
      y: rect.y + (a.pp.y * options.microModeScale - viewBox.minY) * options.zoom }
  })
  await page.mouse.click(point.x, point.y)
  await page.evaluate(() => {
    const editor = window.ketcher!.editor
    if (!editor.struct().atoms.get(1)?.radical) throw new Error('未加上自由基')
    editor.selection({ atoms: [4, 5, 6, 7, 8, 9], bonds: [3, 4, 5, 6, 7, 8] })
  })
  const before = await snapshot(page)
  await open(page, 'zh-CN')
  const value = await readResult(page, 15000)
  expect(value.basic.join('').replace(/\s/g, '')).toMatch(/C[6₆]H[6₆]/)
  expect(value.basic.join('')).toContain('78.04695')
  expect(value.peaks.length).toBeGreaterThan(1)
  expect((await snapshot(page)).ket).toEqual(before.ket)
  expect((await snapshot(page)).selection).toEqual(before.selection)
})


async function templateBoard(page: Page) {
  await page.getByTestId('mold-template-exp').click()
  await page.mouse.move(155, 180)
  await page.mouse.down()
  await page.mouse.move(260, 285, { steps: 6 })
  await page.mouse.up()
  await expect(page.locator('.tlc-spot-hit')).toHaveCount(4)
}

async function propertyAtom(page: Page, id: number) {
  return page.evaluate(id => {
    const editor = window.ketcher!.editor
    const { clientArea, options, viewBox } = editor.render
    const a = editor.struct().atoms.get(id)!
    const rect = clientArea.getBoundingClientRect()
    return { x: rect.x + (a.pp.x * options.microModeScale - viewBox.minX) * options.zoom,
      y: rect.y + (a.pp.y * options.microModeScale - viewBox.minY) * options.zoom }
  }, id)
}

async function verifyHydrocarbon(page: Page, carbon: number, hydrogen: number, ion: boolean, locale: Locale = 'zh-CN') {
  const before = await snapshot(page)
  const dialog = await open(page, locale)
  const result = await readResult(page, 15000)
  const [formula, exact, weight, percent] = result.basic
  const mass = 12 * carbon + 1.00782503223 * hydrogen
  const mean = 12.011 * carbon + 1.008 * hydrogen
  const fraction = 100 * 12.011 * carbon / mean
  expect(formula?.replace(/\s/g, '')).toEqual('C' + carbon + 'H' + hydrogen)
  expect(Number.parseFloat(exact!)).toBeCloseTo(mass, 5)
  expect(Number.parseFloat(weight!)).toBeCloseTo(mean, 5)
  expect(percent).toBe('C ' + fraction.toFixed(2) + '% H ' + (100 - fraction).toFixed(2) + '%')
  if (ion) {
    await expect(dialog).toContainText('目前只支持中性分子的质量分布')
    expect(result.peaks).toHaveLength(0)
  } else {
    expect(result.peaks.length).toBeGreaterThan(1)
    expect(Number.parseFloat(result.peaks[0][0])).toBeCloseTo(mass, 6)
    expect(result.peaks[0][1]).toBe('100%')
  }
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  expect(await snapshot(page)).toEqual(before)
  return result
}

test('F-054 / F-055 TLC 与苯同稿，完整选择带电、双重态或自由基离子的四碳链', async () => {
  test.setTimeout(110_000)
  const { page } = await start()
  await templateBoard(page)
  for (const suffix of ['radical', 'plain', 'circle', 'ion']) {
    for (const charge of (suffix === 'radical' ? [0] : [1, -1])) {
      await load(page, 'CCCC.C1=CC=CC=C1')
      if (!charge) await page.getByTestId('mold-radical').click()
      else {
        const tool = 'mold-charge-' + (charge === 1 ? 'plus' : 'minus')
        await page.getByTestId(tool).click({ delay: 550 })
        await page.getByTestId(tool + '-' + (suffix === 'ion' ? 'radical' : suffix)).click()
      }
      const point = await propertyAtom(page, 1)
      await page.mouse.click(point.x, point.y)
      const state = await page.evaluate(() => {
        const editor = window.ketcher!.editor
        const a = editor.struct().atoms.get(1)!
        editor.selection({ atoms: [0, 1, 2, 3], bonds: [0, 1, 2] })
        return [a.charge || 0, a.radical || 0]
      })
      expect(state).toEqual([charge, suffix === 'radical' || suffix === 'ion' ? 2 : 0])
      await verifyHydrocarbon(page, 4, suffix === 'ion' ? 8 : 9, !!charge)
      await expect(page.locator('.tlc-spot-hit')).toHaveCount(4)
    }
  }
})

test('F-054 English, sole molecule with a radical and TLC on the canvas', async () => {
  const { page } = await start('en')
  await load(page, 'CCCC')
  await page.getByTestId('mold-radical').click()
  const p = await propertyAtom(page, 1)
  await page.mouse.click(p.x, p.y)
  await templateBoard(page)
  await page.mouse.click(220, 550)
  await verifyHydrocarbon(page, 4, 9, false, 'en')
})

test('F-055 框选收合 Me、Et、Ph 连接的分子，四项属性及峰表与展开式一致', async () => {
  test.setTimeout(110_000)
  const { page } = await start()
  await templateBoard(page)
  for (const [label, smiles, c, h] of [['me', 'CCC', 3, 8], ['et', 'CCCC', 4, 10], ['ph', 'CCc1ccccc1', 8, 10]] as const) {
    await load(page, smiles)
    const control = await verifyHydrocarbon(page, c, h, false)
    await load(page, 'CC.C1=CC=CC=C1')
    await page.getByTestId('mold-rgroup-label').click({ delay: 550 })
    await page.getByTestId('mold-group-' + label).click()
    const anchor = await propertyAtom(page, 0)
    await page.mouse.click(anchor.x, anchor.y)
    await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
    await page.mouse.click(220, 550)
    const group = await page.evaluate(() => {
      const item = [...window.ketcher!.editor.struct().sgroups.values()][0]
      return { name: item.data.name, ids: item.atoms, expanded: item.data.expanded }
    })
    expect(group.name.toLowerCase()).toBe(label)
    expect(group.expanded).toBe(false)
    const pts = await Promise.all([0, 1, ...group.ids].map(id => propertyAtom(page, id)))
    await page.mouse.move(Math.min(...pts.map(p => p.x)) - 15, Math.min(...pts.map(p => p.y)) - 18)
    await page.mouse.down()
    await page.mouse.move(Math.max(...pts.map(p => p.x)) + 15, Math.max(...pts.map(p => p.y)) + 18, { steps: 7 })
    await page.mouse.up()
    expect(await page.evaluate(() => window.ketcher!.editor.selection()?.atoms?.length)).toBe(c)
    const result = await verifyHydrocarbon(page, c, h, false)
    expect(result.basic).toEqual(control.basic)
    expect(result.peaks).toEqual(control.peaks)
  }
})

test('F-054 默认属性图标可找回，未定 R 基不猜分子式', async () => {
  const { page } = await start()
  const button = page.locator('[data-toolbar-trigger="structure.compute"]')
  for (const width of [1440, 1024]) {
    await page.setViewportSize({ width, height: 760 })
    await expect(button).toBeInViewport()
    await expect(button).toHaveAccessibleName('基本属性')
    await expect(button.locator('svg')).toBeVisible()
  }
  await button.click({ button: 'right' })
  await page.getByTestId('toolbar-context-menu').getByRole('menuitem', { name: '从导航栏移除' }).click()
  await expect(button).toBeHidden()
  await page.getByTestId('mold-overflow').click()
  await page.getByRole('button', { name: '固定到常用：基本属性', exact: true }).click()
  await page.keyboard.press('Escape')
  await expect(button).toBeInViewport()
  await load(page, 'CC')
  const atom = await propertyAtom(page, 0)
  await page.getByTestId('mold-rgroup-label').click()
  await page.mouse.click(atom.x, atom.y)
  await page.getByText('R1', { exact: true }).filter({ visible: true }).first().click()
  await page.getByText('应用', { exact: true }).filter({ visible: true }).click()
  await expect.poll(() => page.evaluate(() => !!window.ketcher!.editor.struct().atoms.get(0)?.rglabel)).toBe(true)
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await page.evaluate(() => window.ketcher!.editor.selection(null))
  const dialog = await open(page, 'zh-CN')
  await expect(dialog).toContainText('组成无法可靠确定')
  await expect(dialog.locator('table')).toHaveCount(0)
})
