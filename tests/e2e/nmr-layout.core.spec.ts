import { nmrContent, moveInNmr } from './helpers'
import { readFile } from 'node:fs/promises'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { closeApps, isNativeNmrSurface, launchApp, nativeNmrWindowId, openNmr, setNativeNmrBounds, closeNmrSurface } from './helpers'

test.afterEach(closeApps)

const signals = {
  '1H': [
    { id: 's0', delta: 7.5, atoms: [9, 10] },
    { id: 's1', delta: 2.595, atoms: [11, 12] },
    { id: 's2', delta: 7.163, atoms: [13, 14] },
    { id: 's3', delta: 1.211, atoms: [15, 16, 17] },
    { id: 's4', delta: 2.329, atoms: [18, 19, 20] },
  ],
  '13C': [
    { id: 's0', delta: 141.4, atoms: [0] },
    { id: 's1', delta: 128.4, atoms: [1, 2] },
    { id: 's2', delta: 28.53, atoms: [3] },
    { id: 's3', delta: 129.05, atoms: [4, 5] },
    { id: 's4', delta: 15.62, atoms: [6] },
    { id: 's5', delta: 138.7, atoms: [7] },
    { id: 's6', delta: 21.3, atoms: [8] },
  ],
}

/**
 * 预测层在返回前按 δ 升序排序（services/nmr/src/localHoseProvider.ts 的 signals.sort），
 * 峰表、结构标签与导出都沿用该顺序；上面的夹具仍按等价原子组编号排列，所以要以 δ 排序后核对。
 * 排序只决定行的位置，身份仍由每行的 id→title 逐项对上。
 */
function byShift(nucleus: '1H' | '13C') {
  return [...signals[nucleus]].sort((a, b) => a.delta - b.delta)
}

async function source(page: Page) {
  return page.evaluate(async () => ({
    ket: await window.ketcher!.getKet(), selection: JSON.stringify(window.ketcher!.editor.selection()),
    history: { pointer: window.ketcher!.editor.historyPtr, length: window.ketcher!.editor.historyStack.length },
    title: document.title, saved: document.querySelector('[data-testid="document-state"]')?.textContent,
    tabs: [...document.querySelectorAll('.document-tab')].map(tab => ({ text: tab.textContent, active: tab.getAttribute('aria-selected') })),
  }))
}

async function record(name: string, value: unknown) {
  await test.info().attach(name, { body: JSON.stringify(value, null, 2), contentType: 'application/json' })
}

async function screenshot(page: Page, name: string) {
  await test.info().attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

async function measure(modal: Locator) {
  return nmrContent(modal).evaluate(host => {
    const bounds = (element: Element) => element.getBoundingClientRect().toJSON() as { x: number; y: number; width: number; height: number; left: number; top: number; right: number; bottom: number }
    const svgRect = (box: DOMRect) => ({ x: box.x, y: box.y, width: box.width, height: box.height })
    const structure = host.querySelector('.nmr-structure')!
    const svg = structure.querySelector('svg')!
    const frame = bounds(structure)
    const labels = [...host.querySelectorAll<SVGTextElement>('.nmr-shift-label')].map(element => ({
      id: element.parentElement!.getAttribute('data-nmr-signal'), text: element.childNodes[0]?.textContent,
      bounds: bounds(element), box: svgRect(element.getBBox()), weight: getComputedStyle(element).fontWeight,
    }))
    const rings = [...host.querySelectorAll<SVGCircleElement>('.nmr-atom-hit')].map(element => {
      const matrix = element.getScreenCTM()!
      const point = new DOMPoint(element.cx.baseVal.value, element.cy.baseVal.value).matrixTransform(matrix)
      const radius = (element.r.baseVal.value + 1.25) * Math.hypot(matrix.a, matrix.b)
      return { id: element.parentElement!.getAttribute('data-nmr-signal'), x: point.x, y: point.y, radius, stroke: getComputedStyle(element).strokeWidth,
        bounds: { left: point.x - radius, top: point.y - radius, right: point.x + radius, bottom: point.y + radius } }
    })
    const overlaps: unknown[] = []
    for (let i = 0; i < labels.length; i += 1) for (let j = i + 1; j < labels.length; j += 1) {
      const a = labels[i], b = labels[j]
      const width = Math.min(a.bounds.right, b.bounds.right) - Math.max(a.bounds.left, b.bounds.left)
      const height = Math.min(a.bounds.bottom, b.bounds.bottom) - Math.max(a.bounds.top, b.bounds.top)
      if (width > 0.1 && height > 0.1) overlaps.push({ a: a.id, b: b.id, width, height })
    }
    const clipped = [...labels.map(item => ({ kind: 'label', ...item })), ...rings.map(item => ({ kind: 'ring', ...item }))]
      .filter(item => item.bounds.left < frame.left - 0.5 || item.bounds.top < frame.top - 0.5 || item.bounds.right > frame.right + 0.5 || item.bounds.bottom > frame.bottom + 0.5)
    const matrix = svg.getScreenCTM()!
    return {
      viewport: { width: innerWidth, height: innerHeight }, window: bounds(host), structure: frame,
      viewBox: svgRect(svg.viewBox.baseVal), matrix: { a: matrix.a, b: matrix.b, c: matrix.c, d: matrix.d, e: matrix.e, f: matrix.f },
      spectrum: bounds(host.querySelector('.nmr-spectrum')!), axis: [...host.querySelectorAll('.nmr-axis')].map(bounds),
      labels, rings, overlaps, clipped,
      atoms: [...svg.querySelectorAll<SVGGraphicsElement>('[data-atom-id]')].map(element => ({ id: element.getAttribute('data-atom-id'), bounds: bounds(element) })),
    }
  })
}

async function hoverPoint(page: Page, modal: Locator, kind: 'atom' | 'peak' | 'label', id: string | number) {
  const selector = kind === 'atom' ? `[data-atom-id="${id}"]` : kind === 'peak' ? `[data-nmr-peak="${id}"]` : `[data-nmr-signal="${id}"] .nmr-shift-label`
  const point = await nmrContent(modal).locator(selector).evaluate((element, targetKind) => {
    const graphics = element as SVGGraphicsElement
    const box = graphics.getBBox()
    const point = targetKind === 'peak'
      ? new DOMPoint(Number(/^M([-\d.]+)/.exec(element.getAttribute('d')!)![1]), 100).matrixTransform(graphics.ownerSVGElement!.getScreenCTM()!)
      : new DOMPoint(box.x + box.width / 2, box.y + box.height / 2).matrixTransform(graphics.getScreenCTM()!)
    return { x: point.x, y: point.y }
  }, kind)
  await moveInNmr(page, modal, point)
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())))
  const observed = await nmrContent(modal).evaluate((host, position) => {
    const target = document.elementFromPoint(position.x, position.y)
    const hit = target?.closest('[data-nmr-peak-hit]')
    const atoms = [...host.querySelectorAll<SVGGraphicsElement>('[data-atom-id]')].map(atom => {
      const box = atom.getBBox()
      const point = new DOMPoint(box.x + box.width / 2, box.y + box.height / 2).matrixTransform(atom.getScreenCTM()!)
      return { id: Number(atom.getAttribute('data-atom-id')), x: point.x, y: point.y }
    })
    return {
      point: position, target: target?.outerHTML, nativeTitle: hit?.querySelector('title')?.textContent,
      tooltip: host.querySelector('[role="tooltip"]')?.textContent,
      tooltipIds: host.querySelector('[role="tooltip"]')?.getAttribute('data-nmr-tooltip-signals'),
      ids: [...host.querySelectorAll('.nmr-peak.active')].map(peak => peak.getAttribute('data-nmr-peak')),
      atoms: [...host.querySelectorAll<SVGCircleElement>('[data-nmr-signal].active circle')].map(ring => {
        const point = new DOMPoint(ring.cx.baseVal.value, ring.cy.baseVal.value).matrixTransform(ring.getScreenCTM()!)
        const nearest = atoms.map(atom => ({ id: atom.id, distance: Math.hypot(point.x - atom.x, point.y - atom.y) })).sort((a, b) => a.distance - b.distance)[0]
        return { ...nearest, stroke: Number.parseFloat(getComputedStyle(ring).strokeWidth) }
      }),
    }
  }, point)
  await record(`${kind}-${id}`, observed)
  return observed
}

for (const nucleus of ['1H', '13C'] as const) {
  for (const [size, viewport] of [['default', { width: 1440, height: 900 }], ['narrow', { width: 900, height: 780 }]] as const) {
    test(`09A-2 ${nucleus} ${size}: measured layout and actual hover correspondence`, async () => {
      const { page } = await launchApp()
      await page.setViewportSize(viewport)
      await page.evaluate(() => window.ketcher!.setMolecule('CCc1ccc(C)cc1'))
      await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
      await page.evaluate(() => window.ketcher!.editor.selection('all'))
      const before = await source(page)
      await record('source-before', before)
      await record('fixed-expected-zero-based-atoms', signals[nucleus])
      const nmrPage = await openNmr(page, nucleus)
      const modal = nmrPage.getByTestId('nmr-modal')
      await expect(nmrContent(modal).locator('.nmr-shift-label')).toHaveCount(signals[nucleus].length, { timeout: 60000 })
      if (isNativeNmrSurface(page, nmrPage)) {
        const nativeId = await nativeNmrWindowId(nmrPage)
        if (nativeId !== null) await setNativeNmrBounds(page, nativeId, size === 'narrow' ? { width: 900, height: 780 } : { width: 920, height: 660 })
      }
      await nmrPage.mouse.move(5, 5)
      const initial = await measure(modal)
      await record('initial-measurements', initial)
      await screenshot(nmrPage, 'initial-layout')
      await test.info().attach('initial-structure', { body: await nmrContent(modal).locator('.nmr-structure svg').evaluate(svg => svg.outerHTML), contentType: 'image/svg+xml' })
      expect.soft(initial.overlaps, 'disjoint rendered labels').toEqual([])
      expect.soft(initial.clipped, 'labels and full active ring bounds inside structure').toEqual([])
      expect.soft(initial.spectrum.height, 'expanded spectrum panel').toBeGreaterThan(250)
      expect.soft(initial.window.right, 'window controls stay in the viewport').toBeLessThanOrEqual(viewport.width)
      if (size === 'narrow') expect.soft(initial.window.width).toBeLessThan(920)
      for (const signal of signals[nucleus]) {
        for (const [kind, id] of [...signal.atoms.map(atom => ['atom', atom] as const), ['label', signal.id], ['peak', signal.id]] as const) {
          const observed = await hoverPoint(nmrPage, modal, kind, id)
          expect.soft(observed.ids, `${kind} ${id}`).toEqual([signal.id])
          expect.soft(observed.atoms.map(atom => atom.id).sort((a, b) => a - b)).toEqual([...signal.atoms].sort((a, b) => a - b))
          expect.soft(observed.atoms.every(atom => atom.distance < 1 && atom.stroke > 0)).toBe(true)
          if (kind === 'peak') {
            expect.soft(observed.tooltip ?? observed.nativeTitle, 'tooltip agrees with active peak').toContain(`δ ${signal.delta.toFixed(3)} ppm`)
            await screenshot(nmrPage, `peak-${signal.id}`)
          }
          if (kind === 'label') {
            const active = await measure(modal)
            await record(`active-${signal.id}-measurements`, active)
            expect.soft(active.overlaps, 'bold labels remain disjoint').toEqual([])
            expect.soft(active.clipped, 'active rings and bold labels remain inside').toEqual([])
            await screenshot(nmrPage, `label-${signal.id}`)
          }
        }
      }
      const blank = await nmrContent(modal).locator('.nmr-spectrum').evaluate(element => {
        const point = new DOMPoint(400, 100).matrixTransform((element as SVGSVGElement).getScreenCTM()!)
        return { x: point.x, y: point.y }
      })
      await moveInNmr(nmrPage, modal, blank)
      await expect(nmrContent(modal).locator('.nmr-peak.active, [role="tooltip"]')).toHaveCount(0)
      expect(await source(page)).toEqual(before)
      await closeNmrSurface(page, nmrPage)
      expect(await source(page)).toEqual(before)
      await record('source-after-close', await source(page))
    })
  }
}

for (const nucleus of ['1H', '13C'] as const) {
  test(`09A-2 ${nucleus}: triangle disclosure, full license and actual peak-table clipboard`, async () => {
    const { app, page } = await launchApp()
    await page.setViewportSize({ width: 900, height: 780 })
    if (!app) await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.evaluate(() => window.ketcher!.setMolecule('CCc1ccc(C)cc1'))
    await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
    await page.evaluate(() => window.ketcher!.editor.selection('all'))
    const before = await source(page)
    const nmrPage = await openNmr(page, nucleus)
    const modal = nmrPage.getByTestId('nmr-modal')
    await expect(nmrContent(modal).locator('.nmr-shift-label')).toHaveCount(signals[nucleus].length, { timeout: 60000 })
    if (isNativeNmrSurface(page, nmrPage)) {
      const nativeId = await nativeNmrWindowId(nmrPage)
      if (nativeId !== null) await setNativeNmrBounds(page, nativeId, { width: 900, height: 780 })
    }
    await expect(modal.getByTestId('nmr-open-other')).toHaveCount(0)
    const toggle = nmrContent(modal).getByRole('button', { name: '数据许可说明' })
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await expect(toggle).toHaveText('▸')
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await expect(toggle).toHaveText('▾')
    const license = nmrContent(modal).locator('.nmr-license-popover')
    await expect(license).toContainText('数据来自 nmrshiftdb2（www.nmrshiftdb.org）')
    await expect(license).toContainText('https://sourceforge.net/p/nmrshiftdb2/code/HEAD/tree/trunk/snapshots/nmrshiftdb2datalicense.txt')
    await expect(license).toContainText('licenses/NMRShiftDB-DATA-LICENSE.txt')
    const fullLicense = await readFile('packages/MolSpect-NMR-offline/nmr-data/NMRShiftDB-DATA-LICENSE.txt', 'utf8')
    expect(await license.locator('pre').textContent()).toBe(fullLicense)
    await record('license-content-and-bounds', { text: await license.textContent(), bounds: await license.boundingBox(), toggle: await toggle.boundingBox() })
    await screenshot(nmrPage, 'license-mouse-expanded')
    await toggle.click()
    await expect(license).toHaveCount(0)
    await expect(toggle).toBeFocused()
    await nmrPage.keyboard.press('Enter')
    await expect(license).toBeVisible()
    await screenshot(nmrPage, 'license-keyboard-expanded')
    await nmrPage.keyboard.press('Tab')
    await expect(license).toBeFocused()
    await nmrPage.keyboard.press('End')
    await expect.poll(() => license.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
    await screenshot(nmrPage, 'license-keyboard-end')
    await nmrPage.keyboard.press('Shift+Tab')
    await expect(toggle).toBeFocused()
    await nmrPage.keyboard.press('Space')
    await expect(license).toHaveCount(0)
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await expect(toggle).toBeFocused()
    await modal.getByTestId('nmr-copy-peaks').click()
    await expect(modal.getByTestId('nmr-export-message')).toContainText('峰表已复制')
    const clipboard = app ? await app.evaluate(({ clipboard }) => clipboard.readText()) : await nmrPage.evaluate(() => navigator.clipboard.readText())
    await test.info().attach('actual-clipboard.tsv', { body: clipboard, contentType: 'text/tab-separated-values' })
    // 只去末尾换行，保留末列制表符；否则最后一行会少一列。
    const rows = clipboard.replace(/\r\n/g, '\n').replace(/\n+$/, '').split('\n').map(row => row.split('\t'))
    const ordered = byShift(nucleus)
    await record('expected-peak-table-order', ordered.map(signal => ({ id: signal.id, delta: signal.delta })))
    expect(rows[0]).toEqual(['序号', 'δ (ppm)', '可信度', '匹配层', '样本数', '备注'])
    expect(rows.slice(1).map(row => row[1])).toEqual(ordered.map(signal => signal.delta.toFixed(nucleus === '1H' ? 2 : 1)))
    const seen = new Set<string>()
    for (const [index, row] of rows.slice(1).entries()) {
      const signal = ordered[index]
      expect(row[0]).toBe(String(index + 1))
      seen.add(signal.id)
      const label = nmrContent(modal).locator(`[data-nmr-signal="${signal.id}"] .nmr-shift-label`)
      expect(await label.evaluate(element => element.childNodes[0]?.textContent)).toBe(row[1])
      const title = await label.locator('title').textContent()
      // 位移来自该信号自身的预测值，而不是只比对排序后的数字集合。
      expect(title).toBe(`δ ${signal.delta.toFixed(3)} ppm · ${row[2]}可信`)
      expect(row[3]).toMatch(/^\d+$/)
      expect(row[4]).toMatch(/^\d+$/)
      expect(row[5]).toBe('')
    }
    expect([...seen].sort()).toEqual(ordered.map(signal => signal.id).sort())
    for (const format of ['svg', 'png'] as const) {
      const target = test.info().outputPath(`dense-${nucleus}.${format}`)
      if (app) await app.evaluate(({ dialog }, filePath) => {
        dialog.showSaveDialog = async () => ({ canceled: false, filePath, filterIndex: 1 })
      }, target)
      await modal.getByTestId('nmr-export-toggle').click()
      const download = app ? null : nmrPage.waitForEvent('download')
      await modal.getByTestId(`nmr-export-${format}`).click()
      if (download) {
        const save = nmrPage.getByRole('dialog', { name: '保存文件' })
        await save.locator('input[name="filename"]').fill(`dense-${nucleus}.${format}`)
        await save.getByRole('button', { name: '下载', exact: true }).click()
        await (await download).saveAs(target)
      }
      await expect(modal.getByTestId('nmr-export-message')).toContainText(`已导出 ${format.toUpperCase()}`)
      if (format === 'svg') {
        const notice = modal.getByTestId('nmr-export-message')
        if (isNativeNmrSurface(page, nmrPage)) {
          await expect(notice).toHaveCount(0, { timeout: 8000 })
        } else {
          // Cross the native window's five-second expiry before the next export.
          await nmrPage.evaluate(() => new Promise<void>(resolve => window.setTimeout(resolve, 5100)))
          await expect(notice).toContainText('已导出 SVG')
        }
      }
      const bytes = await readFile(target)
      await test.info().attach(`dense-${nucleus}.${format}`, { path: target, contentType: format === 'svg' ? 'image/svg+xml' : 'image/png' })
      if (format === 'svg') {
        const content = await nmrPage.evaluate(text => {
          const doc = new DOMParser().parseFromString(text, 'image/svg+xml')
          return {
            error: doc.querySelector('parsererror')?.textContent ?? '', title: doc.querySelector('.nmr-title')?.textContent,
            peaks: [...doc.querySelectorAll('[data-nmr-peak]')].map(peak => peak.getAttribute('data-nmr-peak')),
            labels: [...doc.querySelectorAll('[data-nmr-signal] text')].map(label => ({ id: label.parentElement!.getAttribute('data-nmr-signal'), text: label.childNodes[0]?.textContent, weight: label.getAttribute('font-weight') })),
            rings: [...doc.querySelectorAll('[data-nmr-signal] circle')].map(ring => ring.getAttribute('stroke-width')),
            guides: doc.querySelectorAll('[data-nmr-signal] line').length, text: doc.documentElement.textContent,
          }
        }, bytes.toString('utf8'))
        await record('dense-svg-content', content)
        expect(content.error).toBe('')
        expect(content.title).toContain(nucleus === '1H' ? '¹H' : '¹³C')
        const ordered = byShift(nucleus)
        expect(content.peaks).toEqual(ordered.map(signal => signal.id))
        expect(content.labels).toEqual(ordered.map(signal => ({ id: signal.id, text: signal.delta.toFixed(nucleus === '1H' ? 2 : 1), weight: '600' })))
        expect(content.rings).toEqual(ordered.flatMap(signal => signal.atoms.map(() => '0')))
        expect(content.guides).toBe(signals[nucleus].length)
        expect(content.text).toContain('δ / ppm')
        expect(content.text).toContain('Data: NMRShiftDB 2026-03 · nmrshiftdb2 Database License')
      } else {
        expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
        expect(bytes.readUInt32BE(16)).toBe(1800)
        expect(bytes.readUInt32BE(20)).toBe(1544)
        const pixels = await nmrPage.evaluate(async base64 => {
          const image = new Image()
          image.src = `data:image/png;base64,${base64}`
          await image.decode()
          const canvas = document.createElement('canvas')
          canvas.width = image.width; canvas.height = image.height
          const context = canvas.getContext('2d')!
          context.drawImage(image, 0, 0)
          return [[40, 92, 1720, 480], [40, 604, 1720, 800]].map(([x, y, width, height]) => {
            const data = context.getImageData(x, y, width, height).data
            let nonWhite = 0
            for (let index = 0; index < data.length; index += 4) if (data[index] < 245 || data[index + 1] < 245 || data[index + 2] < 245) nonWhite += 1
            return { x, y, width, height, nonWhite }
          })
        }, bytes.toString('base64'))
        await record('dense-png-pixels', pixels)
        expect(pixels.every(region => region.nonWhite > 1000)).toBe(true)
      }
    }
    expect(await source(page)).toEqual(before)
    await closeNmrSurface(page, nmrPage)
    expect(await source(page)).toEqual(before)
    await record('source-unchanged', before)
  })
}
