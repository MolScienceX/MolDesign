import { nmrContent, moveInNmr } from './helpers'
import { readFile } from 'node:fs/promises'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { closeApps, controlNativeNmrWindow, isNativeNmrSurface, launchApp, nativeNmrWindowId, nativeNmrWindowSnapshots, openNmr, setNativeNmrBounds, closeNmrSurface, selectEnglishForNextLaunch } from './helpers'

test.afterEach(closeApps)

const sample = {
  smiles: 'CCc1ccc(C)cc1',
  '1H': [
    { id: 's3', delta: 1.211, atoms: [15, 16, 17] },
    { id: 's4', delta: 2.329, atoms: [18, 19, 20] },
    { id: 's1', delta: 2.595, atoms: [11, 12] },
    { id: 's2', delta: 7.163, atoms: [13, 14] },
    { id: 's0', delta: 7.5, atoms: [9, 10] },
  ],
  '13C': [
    { id: 's4', delta: 15.62, atoms: [6] },
    { id: 's6', delta: 21.3, atoms: [8] },
    { id: 's2', delta: 28.53, atoms: [3] },
    { id: 's1', delta: 128.4, atoms: [1, 2] },
    { id: 's3', delta: 129.05, atoms: [4, 5] },
    { id: 's5', delta: 138.7, atoms: [7] },
    { id: 's0', delta: 141.4, atoms: [0] },
  ],
}

async function prepare(page: Page, smiles: string) {
  await page.evaluate(value => window.ketcher!.setMolecule(value), smiles)
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await page.evaluate(() => window.ketcher!.editor.selection('all'))
}

async function sourceSnapshot(page: Page) {
  return page.evaluate(async () => {
    const k = window.ketcher!
    return {
      ket: await k.getKet(), selection: JSON.stringify(k.editor.selection()),
      history: { pointer: k.editor.historyPtr, length: k.editor.historyStack.length },
      title: document.title, saved: document.querySelector('[data-testid="document-state"]')?.textContent,
      tabs: [...document.querySelectorAll('.document-tab')].map(tab => ({ text: tab.textContent, active: tab.getAttribute('aria-selected') })),
    }
  })
}

async function record(name: string, value: unknown) {
  await test.info().attach(name, { body: JSON.stringify(value, null, 2), contentType: 'application/json' })
}

async function screenshot(page: Page, name: string) {
  await test.info().attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

async function highlightState(modal: Locator) {
  return nmrContent(modal).evaluate(host => ({
    signal: host.querySelector<HTMLElement>('.nmr-structure')!.dataset.highlightedSignal,
    peaks: [...host.querySelectorAll<SVGElement>('.nmr-peak.active')].map(peak => peak.dataset.nmrPeak),
    groups: [...host.querySelectorAll<SVGGElement>('[data-nmr-signal]')].map(group => {
      const ring = group.querySelector('circle')!
      const label = group.querySelector('text')
      return {
        signal: group.dataset.nmrSignal, active: group.classList.contains('active'),
        strokeWidth: Number.parseFloat(getComputedStyle(ring).strokeWidth),
        stroke: getComputedStyle(ring).stroke, opacity: getComputedStyle(ring).opacity,
        fontWeight: label ? getComputedStyle(label).fontWeight : null,
      }
    }),
  }))
}

async function moveToPeak(page: Page, modal: Locator, id: string, y = 100) {
  const point = await nmrContent(modal).locator(`[data-nmr-peak="${id}"]`).evaluate((peak, svgY) => {
    const x = Number(/^M([-\d.]+)/.exec(peak.getAttribute('d')!)![1])
    const svg = (peak as SVGPathElement).ownerSVGElement!
    const screen = new DOMPoint(x, svgY).matrixTransform(svg.getScreenCTM()!)
    return { x: screen.x, y: screen.y, svgX: x, svgY }
  }, y)
  await moveInNmr(page, modal, point)
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())))
  return point
}

async function moveToAtom(page: Page, modal: Locator, atomIndex: number) {
  const point = await nmrContent(modal).locator(`[data-atom-id="${atomIndex}"]`).evaluate(element => {
    const atom = element as SVGGraphicsElement
    const box = atom.getBBox()
    const screen = new DOMPoint(box.x + box.width / 2, box.y + box.height / 2).matrixTransform(atom.getScreenCTM()!)
    return { x: screen.x, y: screen.y, atomIndex: Number(atom.getAttribute('data-atom-id')) }
  })
  await moveInNmr(page, modal, point)
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())))
  return point
}

async function activeAtoms(modal: Locator) {
  return nmrContent(modal).evaluate(host => {
    const atoms = [...host.querySelectorAll<SVGGraphicsElement>('[data-atom-id]')].map(atom => {
      const box = atom.getBBox()
      const point = new DOMPoint(box.x + box.width / 2, box.y + box.height / 2).matrixTransform(atom.getScreenCTM()!)
      return { id: Number(atom.getAttribute('data-atom-id')), x: point.x, y: point.y }
    })
    return [...host.querySelectorAll<SVGCircleElement>('[data-nmr-signal].active circle')].map(ring => {
      const point = new DOMPoint(ring.cx.baseVal.value, ring.cy.baseVal.value).matrixTransform(ring.getScreenCTM()!)
      const nearest = atoms.map(atom => ({ ...atom, distance: Math.hypot(point.x - atom.x, point.y - atom.y) }))
        .sort((a, b) => a.distance - b.distance)[0]
      return { atomIndex: nearest.id, distance: nearest.distance }
    }).sort((a, b) => a.atomIndex - b.atomIndex)
  })
}

async function expectHighlight(modal: Locator, id: string | string[], atomIndices: readonly number[]) {
  const ids = typeof id === 'string' ? [id] : id
  await expect(nmrContent(modal).locator('.nmr-structure')).toHaveAttribute('data-highlighted-signal', ids.join(' '))
  await expect.poll(async () => (await highlightState(modal)).peaks).toEqual(ids)
  const actual = await activeAtoms(modal)
  expect(actual.map(atom => atom.atomIndex)).toEqual([...atomIndices].sort((a, b) => a - b))
  expect(actual.every(atom => atom.distance < 1)).toBe(true)
  const state = await highlightState(modal)
  expect(state.groups.filter(group => group.active).every(group => ids.includes(group.signal!) && group.strokeWidth > 0 && Number(group.opacity) > 0)).toBe(true)
  expect(state.groups.filter(group => !group.active).every(group => group.strokeWidth === 0)).toBe(true)
  expect(state.groups.filter(group => group.active && group.fontWeight !== null).every(group => group.fontWeight === '800')).toBe(true)
}

async function expectNoHighlight(modal: Locator) {
  await expect(nmrContent(modal).locator('.nmr-structure')).toHaveAttribute('data-highlighted-signal', '')
  await expect(nmrContent(modal).locator('.nmr-peak.active, [data-nmr-signal].active')).toHaveCount(0)
  expect((await highlightState(modal)).groups.every(group => group.strokeWidth === 0)).toBe(true)
}

async function tabTo(page: Page, target: Locator) {
  for (let index = 0; index < 60; index += 1) {
    if (await target.evaluate(element => element === document.activeElement)) return
    await page.keyboard.press('Tab')
  }
  throw new Error('Keyboard did not reach the requested NMR action')
}

for (const nucleus of ['1H', '13C'] as const) {
  test(`09A-1 ${nucleus}: rendered atoms, equivalent groups, adjacent peaks and blank space`, async () => {
    const { page } = await launchApp()
    await prepare(page, sample.smiles)
    const before = await sourceSnapshot(page)
    await record('source-before', before)
    await record('fixed-expected-molfile-numbering-zero-based', sample[nucleus])
    const nmrPage = await openNmr(page, nucleus)
    const modal = nmrPage.getByTestId('nmr-modal')
    await expect(nmrContent(modal).locator('.nmr-shift-label')).toHaveCount(sample[nucleus].length, { timeout: 60000 })
    await screenshot(nmrPage, `${nucleus}-initial-layout`)
    await record('initial-layout', await nmrContent(modal).evaluate(host => ({
      viewport: { width: innerWidth, height: innerHeight },
      window: host.getBoundingClientRect().toJSON(),
      structure: host.querySelector('.nmr-structure')!.getBoundingClientRect().toJSON(),
      spectrum: host.querySelector('.nmr-spectrum')!.getBoundingClientRect().toJSON(),
      labels: [...host.querySelectorAll('.nmr-shift-label')].map(label => ({ text: label.childNodes[0]?.textContent, bounds: label.getBoundingClientRect().toJSON() })),
    })))
    for (const signal of sample[nucleus]) {
      const group = nmrContent(modal).locator(`[data-nmr-signal="${signal.id}"]`)
      await expect(group).toHaveCount(signal.atoms.length)
      expect(await group.locator('.nmr-shift-label').evaluate(label => label.childNodes[0]?.textContent))
        .toBe(signal.delta.toFixed(nucleus === '1H' ? 2 : 1))
      const title = await group.locator('title').textContent()
      expect(title).toMatch(/^δ -?\d+\.\d{3} ppm · [高中低]可信$/)
      expect(title).toContain(`δ ${signal.delta.toFixed(3)} ppm`)
    }
    for (const signal of sample[nucleus]) {
      for (const atomIndex of signal.atoms) {
        const point = await moveToAtom(nmrPage, modal, atomIndex)
        await record(`atom-${atomIndex}-observed`, { point, state: await highlightState(modal), atoms: await activeAtoms(modal) })
        await screenshot(nmrPage, `${nucleus}-atom-${atomIndex}`)
        await expectHighlight(modal, signal.id, signal.atoms)
      }
    }
    for (const signal of sample[nucleus]) {
      const point = await moveToPeak(nmrPage, modal, signal.id)
      const expected = await nmrContent(modal).locator(`[data-nmr-signal="${signal.id}"] title`).textContent()
      await expect(nmrContent(modal).locator('.nmr-peak-tooltip')).toHaveText(expected!)
      await record(`peak-${signal.id}-observed`, { point, state: await highlightState(modal), atoms: await activeAtoms(modal) })
      await screenshot(nmrPage, `${nucleus}-peak-${signal.id}`)
      await expectHighlight(modal, signal.id, signal.atoms)
    }
    for (const y of [-7, 217]) {
      const point = await moveToPeak(nmrPage, modal, sample[nucleus][0].id, y)
      await screenshot(nmrPage, `${nucleus}-blank-y-${y}`)
      await record(`blank-y-${y}`, { point, state: await highlightState(modal) })
      await expectNoHighlight(modal)
    }
    const blank = await nmrContent(modal).locator('.nmr-spectrum').evaluate(svg => {
      const point = new DOMPoint(400, 100).matrixTransform((svg as SVGSVGElement).getScreenCTM()!)
      return { x: point.x, y: point.y }
    })
    await moveInNmr(nmrPage, modal, blank)
    await expectNoHighlight(modal)
    await moveToPeak(nmrPage, modal, sample[nucleus][0].id)
    const structureBlank = await nmrContent(modal).locator('.nmr-structure').boundingBox()
    await nmrPage.mouse.move(structureBlank!.x + 8, structureBlank!.y + structureBlank!.height / 2)
    await expectNoHighlight(modal)
    expect(await sourceSnapshot(page)).toEqual(before)
    await closeNmrSurface(page, nmrPage)
    expect(await sourceSnapshot(page)).toEqual(before)
    await record('source-after-close', await sourceSnapshot(page))
  })

  test(`09A-1 ${nucleus}: hover export SVG/PNG, keyboard action and close preserve source`, async () => {
    const { app, page } = await launchApp()
    await prepare(page, 'c1ccccc1')
    const before = await sourceSnapshot(page)
    await record('source-before', before)
    const nmrPage = await openNmr(page, nucleus)
    const modal = nmrPage.getByTestId('nmr-modal')
    await expect(nmrContent(modal).locator('.nmr-shift-label')).toHaveCount(1, { timeout: 60000 })
    const id = await nmrContent(modal).locator('[data-nmr-peak]').getAttribute('data-nmr-peak')
    expect(id).not.toBeNull()
    let hoveredPng: Buffer | undefined
    for (const [format, hovered] of [['svg', true], ['png', true], ['png', false]] as const) {
      const stateName = hovered ? 'hover' : 'clear'
      await modal.getByTestId('nmr-copy-peaks').click()
      await expect(modal.getByTestId('nmr-export-message')).toContainText('峰表已复制')
      await tabTo(nmrPage, modal.getByTestId('nmr-export-toggle'))
      const point = hovered ? await moveToPeak(nmrPage, modal, id!) : null
      await expect(nmrContent(modal).locator('.nmr-peak.active')).toHaveCount(hovered ? 1 : 0)
      await record(`${format}-${stateName}-before-export`, { point, state: await highlightState(modal) })
      await screenshot(nmrPage, `${nucleus}-${format}-${stateName}`)
      const target = test.info().outputPath(`${nucleus}-${stateName}.${format}`)
      if (app) await app.evaluate(({ dialog }, filePath) => {
        dialog.showSaveDialog = async () => ({ canceled: false, filePath, filterIndex: 1 })
      }, target)
      await nmrPage.keyboard.press('Enter')
      const button = modal.getByTestId(`nmr-export-${format}`)
      await tabTo(nmrPage, button)
      await expect(nmrContent(modal).locator('.nmr-peak.active')).toHaveCount(hovered ? 1 : 0)
      const downloadEvent = app ? null : nmrPage.waitForEvent('download')
      await nmrPage.keyboard.press('Enter')
      if (downloadEvent) {
        const save = nmrPage.getByRole('dialog', { name: '保存文件' })
        await expect(save).toBeVisible()
        await save.locator('input[name="filename"]').fill(`${nucleus}-${stateName}.${format}`)
        await save.getByRole('button', { name: '下载', exact: true }).click()
        await (await downloadEvent).saveAs(target)
      }
      await expect(modal.getByTestId('nmr-export-message')).toContainText(`已导出 ${format.toUpperCase()}`)
      const bytes = await readFile(target)
      await test.info().attach(`${nucleus}-export-${format}-${stateName}`, { path: target, contentType: format === 'svg' ? 'image/svg+xml' : 'image/png' })
      if (format === 'svg') {
        const result = await nmrPage.evaluate(text => {
          const doc = new DOMParser().parseFromString(text, 'image/svg+xml')
          return {
            error: doc.querySelector('parsererror')?.textContent ?? '',
            rings: [...doc.querySelectorAll('[data-nmr-signal] circle')].map(circle => circle.getAttribute('stroke-width')),
            weights: [...doc.querySelectorAll('[data-nmr-signal] text')].map(label => label.getAttribute('font-weight')),
            peaks: doc.querySelectorAll('[data-nmr-peak]').length,
            text: doc.documentElement.textContent,
          }
        }, bytes.toString('utf8'))
        await record('svg-export-inspection', result)
        expect(result.error).toBe('')
        expect(result.peaks).toBe(1)
        expect(result.rings.length).toBe(6)
        expect(result.rings.every(width => Number(width) === 0)).toBe(true)
        expect(result.weights.every(weight => weight === '600')).toBe(true)
        expect(result.text).toContain('nmrshiftdb2 Database License')
      } else {
        expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
        expect(bytes.readUInt32BE(16)).toBe(1800)
        expect(bytes.readUInt32BE(20)).toBe(1544)
        expect(bytes.length).toBeGreaterThan(4096)
        if (hovered) hoveredPng = bytes
        else {
          expect(bytes.equals(hoveredPng!)).toBe(true)
          await record('png-hover-clear-comparison', { identicalBytes: true, bytes: bytes.length, width: 1800, height: 1544 })
        }
      }
    }
    const downloads: string[] = []
    nmrPage.on('download', download => downloads.push(download.suggestedFilename()))
    if (app) await app.evaluate(({ dialog }) => {
      dialog.showSaveDialog = async () => ({ canceled: true, filePath: '' })
    })
    await modal.getByTestId('nmr-export-toggle').click()
    await modal.getByTestId('nmr-export-svg').click()
    if (!app) {
      const save = nmrPage.getByRole('dialog', { name: '保存文件' })
      await expect(save).toBeVisible()
      await save.getByRole('button', { name: '取消', exact: true }).click()
      await expect(save).toHaveCount(0)
    }
    await expect(modal.getByTestId('nmr-export-message')).toHaveCount(0)
    expect(downloads).toEqual([])
    expect(await sourceSnapshot(page)).toEqual(before)
    await closeNmrSurface(page, nmrPage)
    await expect(page.locator('[data-nmr-window-id]')).toHaveCount(0)
    expect(await sourceSnapshot(page)).toEqual(before)
    await record('source-after-close', await sourceSnapshot(page))
  })
}

test('¹H 悬停隐藏浮点尾差、匹配层数和样本数，结构静态标注仍为两位', async () => {
  const { page } = await launchApp()
  await prepare(page, 'COC(=O)Cc1ccccc1')
  const nmrPage = await openNmr(page, '1H')
  const modal = nmrPage.getByTestId('nmr-modal')
  const title = nmrContent(modal).locator('.nmr-shift-label title').filter({ hasText: '3.722' })
  await expect(title).toHaveText('δ 3.722 ppm · 高可信', { timeout: 60000 })
  const target = await title.evaluate(node => ({
    id: node.closest('[data-nmr-signal]')!.getAttribute('data-nmr-signal'),
    label: node.parentElement!.childNodes[0].textContent,
  }))
  expect(target.label).toBe('3.72')
  await moveToPeak(nmrPage, modal, target.id!)
  await expect(nmrContent(modal).getByRole('tooltip')).toHaveText('δ 3.722 ppm · 高可信')
  await screenshot(nmrPage, '1H-hover-three-decimals')
})

test('English ¹H structure and peak tooltips use the same three decimals and confidence', async () => {
  const launched = await launchApp()
  await selectEnglishForNextLaunch(launched.page)
  if (launched.app) await closeApps()
  else await launched.page.reload()
  const { page, app } = launched.app ? await launchApp() : launched
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page.getByTestId('editor-status')).toHaveText(/Molecular structure editor ready/)
  await prepare(page, 'COC(=O)Cc1ccccc1')
  const next = app?.waitForEvent('window')
  await page.getByRole('button', { name: 'NMR prediction', exact: true }).click({ delay: 550 })
  await page.getByRole('button', { name: '¹H prediction', exact: true }).click()
  const surface = next ? await next : page
  const modal = surface.getByTestId('nmr-modal')
  const title = nmrContent(modal).locator('.nmr-shift-label title').filter({ hasText: '3.722' })
  await expect(title).toHaveText('δ 3.722 ppm · High confidence', { timeout: 60000 })
  const id = await title.evaluate(node => node.closest('[data-nmr-signal]')!.getAttribute('data-nmr-signal'))
  await moveToPeak(surface, modal, id!)
  await expect(nmrContent(modal).getByRole('tooltip')).toHaveText('δ 3.722 ppm · High confidence')
})

test('09A-1 coincident proton peaks retain both contributing signal groups', async () => {
  const { page } = await launchApp()
  await prepare(page, 'CCc1ccccc1')
  const before = await sourceSnapshot(page)
  const nmrPage = await openNmr(page, '1H')
  const modal = nmrPage.getByTestId('nmr-modal')
  await expect(nmrContent(modal).locator('.nmr-shift-label')).toHaveCount(5, { timeout: 60000 })
  await moveToAtom(nmrPage, modal, 12)
  await expectHighlight(modal, 's2', [12, 13])
  await moveToAtom(nmrPage, modal, 17)
  await expectHighlight(modal, 's4', [17])
  await moveToPeak(nmrPage, modal, 's4')
  await expect(nmrContent(modal).locator('.nmr-peak-tooltip > div')).toHaveText([/^δ 7\.350 ppm · [高中低]可信$/, /^δ 7\.350 ppm · [高中低]可信$/])
  await screenshot(nmrPage, '1H-coincident-7.35')
  await record('coincident-observed', { state: await highlightState(modal), atoms: await activeAtoms(modal) })
  await expectHighlight(modal, ['s2', 's4'], [12, 13, 17])
  await moveToPeak(nmrPage, modal, 's0')
  await expectHighlight(modal, 's0', [8, 9])
  expect(await sourceSnapshot(page)).toEqual(before)
})

test('09A-1 two actual result windows isolate identical signal IDs, restore and close', async () => {
  const { page } = await launchApp()
  await prepare(page, sample.smiles)
  const before = await sourceSnapshot(page)
  const first = await openNmr(page, '1H')
  if (isNativeNmrSurface(page, first)) {
    // B7-09B：桌面壳用两扇独立系统窗口；摆位/最小化/最大化由主进程窗口 API 驱动，
    // 真实标题栏拖动与边缘手势见交付报告口径。
    const protonId = (await nativeNmrWindowId(first))!
    const second = await openNmr(page, '13C')
    const carbonId = (await nativeNmrWindowId(second))!
    const proton = first.getByTestId('nmr-modal')
    const carbon = second.getByTestId('nmr-modal')
    await expect(nmrContent(proton).locator('.nmr-shift-label')).toHaveCount(5, { timeout: 60000 })
    await expect(nmrContent(carbon).locator('.nmr-shift-label')).toHaveCount(7, { timeout: 60000 })
    const protonBounds = await setNativeNmrBounds(page, protonId, { x: 40, y: 40, width: 620, height: 560 })
    const carbonBounds = await setNativeNmrBounds(page, carbonId, { x: 700, y: 40, width: 620, height: 560 })
    expect(protonBounds.x + protonBounds.width).toBeLessThanOrEqual(carbonBounds.x)
    await record('two-window-layout', { proton: protonBounds, carbon: carbonBounds })
    let previousSurface: Page | null = null
    for (const [targetPage, target, other, nucleus] of [
      [first, proton, carbon, '1H'],
      [second, carbon, proton, '13C'],
    ] as const) {
      // 独立窗口之间切换：聚焦目标窗，并让上一扇窗的指针真正离开结构区，
      // 否则浏览器不会跨窗口派发 pointerleave。
      await targetPage.bringToFront()
      if (previousSurface && previousSurface !== targetPage) await previousSurface.mouse.move(2, 2)
      previousSurface = targetPage
      for (const id of ['s1', 's3']) {
        const signal = sample[nucleus].find(item => item.id === id)!
        await moveToAtom(targetPage, target, signal.atoms[0])
        await expectHighlight(target, id, signal.atoms)
        await expectNoHighlight(other)
        await moveToPeak(targetPage, target, id)
        await expectHighlight(target, id, signal.atoms)
        await expectNoHighlight(other)
        await screenshot(targetPage, `two-window-${nucleus}-${id}`)
        await record(`two-window-${nucleus}-${id}`, { target: await highlightState(target), other: await highlightState(other) })
      }
    }
    await closeNmrSurface(page, first)
    await expect.poll(async () => (await nativeNmrWindowSnapshots(page)).length).toBe(1)
    // 系统最小化后渲染内容保留；还原后仍能双向悬停。
    expect((await controlNativeNmrWindow(page, carbonId, 'minimize')).minimized).toBe(true)
    await expect(nmrContent(carbon).locator('.nmr-shift-label')).toHaveCount(7)
    expect((await controlNativeNmrWindow(page, carbonId, 'restore')).minimized).toBe(false)
    await moveToPeak(second, carbon, 's1')
    await expectHighlight(carbon, 's1', [1, 2])
    expect((await controlNativeNmrWindow(page, carbonId, 'maximize')).maximized).toBe(true)
    await moveToPeak(second, carbon, 's3')
    await expectHighlight(carbon, 's3', [4, 5])
    await screenshot(second, 'carbon-maximized-highlight')
    expect((await controlNativeNmrWindow(page, carbonId, 'restore')).maximized).toBe(false)
    // 关窗发生在 keydown 内，Playwright 可能在命令返回前看到目标关闭；结果以窗口数为准。
    await second.keyboard.press('Escape').catch(() => undefined)
    await expect.poll(async () => (await nativeNmrWindowSnapshots(page)).length).toBe(0)
    expect(await sourceSnapshot(page)).toEqual(before)
    await record('source-unchanged', { before, after: await sourceSnapshot(page) })
    return
  }
  // 生产 Web：工作区内窗口的拖动、最小化/最大化与 Esc 关闭。
  await page.setViewportSize({ width: 2200, height: 1100 })
  const proton = page.locator('[data-nmr-nucleus="1H"]')
  await expect(nmrContent(proton).locator('.nmr-shift-label')).toHaveCount(5, { timeout: 60000 })
  const title = await proton.locator('.nmr-titlebar strong').boundingBox()
  const bounds = await proton.boundingBox()
  await page.mouse.move(title!.x + 25, title!.y + title!.height / 2)
  await page.mouse.down()
  await page.mouse.move(title!.x + 25 - bounds!.x + 20, title!.y + title!.height / 2, { steps: 12 })
  await page.mouse.up()
  await openNmr(page, '13C')
  const carbon = page.locator('[data-nmr-nucleus="13C"]')
  await expect(nmrContent(carbon).locator('.nmr-shift-label')).toHaveCount(7, { timeout: 60000 })
  const a = await proton.boundingBox()
  const b = await carbon.boundingBox()
  expect(a!.x + a!.width).toBeLessThan(b!.x)
  await record('two-window-layout', { viewport: page.viewportSize(), proton: a, carbon: b })
  for (const [target, other, nucleus] of [[proton, carbon, '1H'], [carbon, proton, '13C']] as const) {
    for (const id of ['s1', 's3']) {
      const signal = sample[nucleus].find(item => item.id === id)!
      await moveToAtom(page, target, signal.atoms[0])
      await expectHighlight(target, id, signal.atoms)
      await expectNoHighlight(other)
      await moveToPeak(page, target, id)
      await expectHighlight(target, id, signal.atoms)
      await expectNoHighlight(other)
      await screenshot(page, `two-window-${nucleus}-${id}`)
      await record(`two-window-${nucleus}-${id}`, { target: await highlightState(target), other: await highlightState(other) })
    }
  }
  await closeNmrSurface(page, proton)
  await expect(page.locator('[data-nmr-window-id]')).toHaveCount(1)
  await carbon.getByTestId('nmr-minimize').click()
  await expect(nmrContent(carbon).locator('.nmr-structure')).toHaveCount(0)
  await carbon.getByTestId('nmr-minimize').click()
  await expect(nmrContent(carbon).locator('.nmr-shift-label')).toHaveCount(7)
  await moveToPeak(page, carbon, 's1')
  await expectHighlight(carbon, 's1', [1, 2])
  await carbon.getByTestId('nmr-maximize').click()
  await moveToPeak(page, carbon, 's3')
  await expectHighlight(carbon, 's3', [4, 5])
  await screenshot(page, 'carbon-maximized-highlight')
  await carbon.getByTestId('nmr-maximize').click()
  await carbon.locator('.nmr-titlebar strong').click()
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-nmr-window-id]')).toHaveCount(0)
  expect(await sourceSnapshot(page)).toEqual(before)
  await record('source-unchanged', { before, after: await sourceSnapshot(page) })
})
