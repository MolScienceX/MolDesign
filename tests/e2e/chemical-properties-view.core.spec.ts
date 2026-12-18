import path from 'node:path'
import { build } from 'vite'
import { expect, test, type Page } from '@playwright/test'
import { closeApps, launchApp } from './helpers'
import type * as Runtime from './helpers/chemicalPropertiesViewRuntime'
import type { UiLocale } from '../../shared/i18n'
import type { ChemicalPropertiesState } from '../../packages/core/src/ketcher/chemicalPropertiesRequest'
import { viewSamples } from '../fixtures/chemicalPropertiesView'

declare global {
  interface Window {
    propertiesViewProbe: typeof Runtime
    propertiesViewHandle: ReturnType<typeof Runtime.mountPropertiesView>
  }
}
let bundle: string
let css: string

test.beforeAll(async () => {
  const output = await build({ configFile: false, publicDir: false, logLevel: 'error',
    // Match the JSX transform to the bundled production React runtime, even under NODE_ENV=test.
    oxc: { jsx: { development: false } },
    define: { 'process.env.NODE_ENV': '"production"' },
    build: { write: false, minify: false, lib: { entry: path.resolve('tests/e2e/helpers/chemicalPropertiesViewRuntime.tsx'), name: 'propertiesViewProbe', formats: ['iife'] } },
  })
  const result = Array.isArray(output) ? output[0] : output
  if (!('output' in result)) throw new Error('Expected an in-memory component bundle')
  const chunk = result.output.find((item) => item.type === 'chunk')
  if (!chunk || chunk.type !== 'chunk') throw new Error('Missing component bundle')
  bundle = chunk.code
  css = result.output.filter((item) => item.type === 'asset' && item.fileName.endsWith('.css'))
    .map((item) => item.type === 'asset' ? String(item.source) : '').join('\n')
})
test.afterEach(closeApps)

async function editorSnapshot(page: Page) {
  return page.evaluate(async () => ({ ket: await window.ketcher!.getKet(), selection: window.ketcher!.editor.selection(),
    history: [window.ketcher!.editor.historyPtr, window.ketcher!.editor.historyStack.length],
    title: document.title, tabs: [...document.querySelectorAll('.document-tab')].map((tab) => tab.textContent) }))
}

async function start() {
  const { page } = await launchApp()
  await page.setViewportSize({ width: 1280, height: 1440 })
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.evaluate((code) => { (0, eval)(code) }, bundle)
  await page.addStyleTag({ content: css })
  await page.evaluate(() => {
    const host = document.createElement('div')
    host.id = 'chemical-properties-test-host'
    host.style.cssText = 'position:fixed;inset:0;z-index:100000;background:var(--color-surface);overflow:auto;padding:16px;'
    const container = document.createElement('div')
    container.id = 'chemical-properties-test-container'
    container.style.cssText = 'width:760px;max-width:100%;margin:auto;'
    host.append(container)
    document.body.append(host)
    window.propertiesViewHandle = window.propertiesViewProbe.mountPropertiesView(container, { state: null, locale: 'zh-CN' })
  })
  return { page, errors }
}

async function render(page: Page, state: ChemicalPropertiesState | null, locale: UiLocale) {
  await page.evaluate((props) => window.propertiesViewHandle.render(props), { state, locale })
}

async function screenshot(page: Page, name: string) {
  const file = test.info().outputPath(`${name}.png`)
  await page.locator('#chemical-properties-test-container').screenshot({ path: file })
  await test.info().attach(name, { path: file, contentType: 'image/png' })
}

async function checkPeaks(page: Page, state: Extract<ChemicalPropertiesState, { status: 'ready' }>) {
  if (state.distribution.status !== 'ok') throw new Error('Expected peaks')
  const peaks = state.distribution.peaks
  const actual = await page.locator('.chemical-properties-result').evaluate((root) => ({
    rows: [...root.querySelectorAll('.chemical-properties-result__peaks tbody tr')].map((row) => ({
      mass: Number(row.children[1].textContent), intensity: Number(row.children[2].textContent!.replace('%', '')),
      exactMass: row.children[1].getAttribute('title'), exactIntensity: row.children[2].getAttribute('title'),
    })),
    sticks: [...root.querySelectorAll('line[data-peak-index]')].map((line) => ({
      x1: Number(line.getAttribute('x1')), x2: Number(line.getAttribute('x2')),
      y1: Number(line.getAttribute('y1')), y2: Number(line.getAttribute('y2')),
    })),
  }))
  await test.info().attach(`peaks-${state.properties.gross}`, { body: JSON.stringify({ input: state, actual }, null, 2), contentType: 'application/json' })
  expect(actual.rows).toHaveLength(peaks.length)
  expect(actual.sticks).toHaveLength(peaks.length)
  const min = Math.min(...peaks.map((peak) => peak.mass)), max = Math.max(...peaks.map((peak) => peak.mass))
  const pad = min === max ? 0.5 : (max - min) * 0.04
  const left = min - pad, right = max + pad
  peaks.forEach((peak, index) => {
    expect(actual.rows[index].mass).toBeCloseTo(peak.mass, 6)
    expect(actual.rows[index].intensity).toBeCloseTo(peak.relativeIntensity, 6)
    expect(actual.rows[index].exactMass).toBe(`${peak.mass} g/mol`)
    expect(actual.rows[index].exactIntensity).toBe(`${peak.relativeIntensity}%`)
    expect(actual.sticks[index].x1).toBeCloseTo(76 + (peak.mass - left) * 544 / (right - left), 8)
    expect(actual.sticks[index].x2).toBe(actual.sticks[index].x1)
    expect(actual.sticks[index].y1).toBe(204)
    expect(actual.sticks[index].y2).toBeCloseTo(204 - peak.relativeIntensity * 1.64, 10)
  })
}

test('07B-2a: bilingual tables and unrounded sticks agree for benzene, bromine and a single peak', async () => {
  const { page, errors } = await start()
  const before = await editorSnapshot(page)
  for (const locale of ['zh-CN', 'en'] as const) {
    for (const sample of ['benzene', 'bromine', 'single'] as const) {
      const state = viewSamples[sample]
      await render(page, state, locale)
      await expect(page.getByRole('img', { name: locale === 'zh-CN' ? '中性分子同位素棒图' : 'Neutral-molecule isotope stick chart' })).toBeVisible()
      await expect(page.getByRole('table', { name: locale === 'zh-CN' ? '常用属性' : 'Common properties', exact: true })).toContainText(state.properties.gross)
      await expect(page.locator('.chemical-properties-result__basic')).toContainText(`${state.properties['monoisotopic-mass']} g/mol`)
      await expect(page.locator('.chemical-properties-result__basic')).toContainText('%')
      await checkPeaks(page, state)
      if (sample === 'benzene') {
        await expect(page.locator('.chemical-properties-result__peaks tbody tr').first()).toContainText('78.046950')
        await expect(page.locator('.chemical-properties-result__peaks tbody tr').nth(1)).toContainText('79.050305')
      }
      if (sample === 'bromine') {
        await expect(page.locator('.chemical-properties-result__peaks tbody tr').nth(3)).toContainText('173.850277')
        await expect(page.locator('.chemical-properties-result__peaks tbody tr').nth(3)).toContainText('100%')
        expect(Number(await page.locator('line[data-peak-index="3"]').getAttribute('y2'))).toBeLessThan(Number(await page.locator('line[data-peak-index="0"]').getAttribute('y2')))
      }
      await screenshot(page, `${sample}-${locale}`)
    }
  }
  expect(await editorSnapshot(page)).toEqual(before)
  expect(errors).toEqual([])
})

test('07B-2a: every replacement clears old results and distribution-only failures retain basic properties', async () => {
  const { page, errors } = await start()
  const before = await editorSnapshot(page)
  const states: Array<ChemicalPropertiesState | null> = [null,
    { status: 'loading', requestId: 2, target: viewSamples.benzene.target },
    ...(['cancelled', 'source-changed', 'closed'] as const).map((reason) => ({ status: 'idle' as const, reason })),
    ...(['editor-unavailable', 'empty-structure', 'single-molecule-partial-selection', 'molecule-selection-required',
      'multiple-molecules-selected', 'unsupported-selection', 'stale-selection', 'unsupported-composition', 'invalid-structure',
      'properties-unavailable', 'composition-unavailable'] as const).map((reason) => ({ status: 'unavailable' as const, requestId: 2, reason })),
  ]
  for (const locale of ['zh-CN', 'en'] as const) {
    for (const state of states) {
      await render(page, viewSamples.benzene, locale)
      await expect(page.locator('.chemical-properties-result__peaks')).toBeVisible()
      await render(page, state, locale)
      await expect(page.locator('.chemical-properties-result table, .chemical-properties-result svg')).toHaveCount(0)
      await expect(page.locator('.chemical-properties-result')).not.toContainText('78.046950')
      await expect(page.locator('.chemical-properties-result [role="status"]')).not.toBeEmpty()
      if (state?.status === 'unavailable' && state.reason === 'single-molecule-partial-selection') {
        await expect(page.locator('.chemical-properties-result [role="status"]')).toHaveText(locale === 'zh-CN'
          ? '请取消选区或完整选中分子后再计算' : 'Clear the selection or select the entire molecule before calculating.')
        await screenshot(page, `partial-${locale}`)
      }
    }
    for (const reason of ['missing-isotope-data', 'non-neutral', 'limit-exceeded'] as const) {
      await render(page, viewSamples.benzene, locale)
      await render(page, { ...viewSamples.ethanol, distribution: { status: 'unavailable', reason } }, locale)
      await expect(page.locator('.chemical-properties-result__basic tbody tr')).toHaveCount(4)
      await expect(page.locator('.chemical-properties-result__basic')).toContainText('C2 H6 O')
      await expect(page.locator('.chemical-properties-result svg, .chemical-properties-result__peaks')).toHaveCount(0)
      await expect(page.locator('.chemical-properties-result [role="status"]')).not.toBeEmpty()
      if (reason === 'missing-isotope-data') await screenshot(page, `distribution-unavailable-${locale}`)
    }
  }
  expect(await editorSnapshot(page)).toEqual(before)
  expect(errors).toEqual([])
})

test('07B-2a: narrow bilingual dense lists remain readable and keyboard scrollable', async () => {
  const { page, errors } = await start()
  const before = await editorSnapshot(page)
  await page.locator('#chemical-properties-test-container').evaluate((element) => { element.style.width = '320px' })
  for (const locale of ['zh-CN', 'en'] as const) {
    await render(page, viewSamples.dense, locale)
    await checkPeaks(page, viewSamples.dense)
    const labels = await page.locator('.chemical-properties-result__peaks tbody td:first-of-type').allTextContents()
    expect(new Set(labels).size).toBe(240)
    const dimensions = await page.locator('.chemical-properties-result').evaluate((root) => {
      const chart = root.querySelector<HTMLElement>('.chemical-properties-result__chart-scroll')!
      const table = root.querySelector<HTMLElement>('.chemical-properties-result__table-scroll')!
      const ticks = [...root.querySelectorAll<SVGTextElement>('.chemical-properties-result__tick text')].map((node) => {
        const rect = node.getBoundingClientRect()
        return { left: rect.left, right: rect.right }
      })
      const indexLineCounts = [...root.querySelectorAll('.chemical-properties-result__peaks tr > :first-child')].map((cell) => {
        const range = document.createRange()
        range.selectNodeContents(cell)
        return range.getClientRects().length
      })
      return { width: root.clientWidth, scrollWidth: root.scrollWidth,
        chart: [chart.clientWidth, chart.scrollWidth], table: [table.clientHeight, table.scrollHeight], ticks, indexLineCounts }
    })
    expect(dimensions.scrollWidth).toBe(dimensions.width)
    expect(dimensions.chart[1]).toBeGreaterThan(dimensions.chart[0])
    expect(dimensions.table[1]).toBe(dimensions.table[0])
    expect(dimensions.indexLineCounts).toEqual(Array.from({ length: 241 }, () => 1))
    dimensions.ticks.slice(1).forEach((tick, i) => expect(tick.left).toBeGreaterThan(dimensions.ticks[i].right))
    const chart = page.getByRole('region', { name: locale === 'zh-CN' ? '棒图，可横向滚动' : 'Stick chart, horizontally scrollable', exact: true })
    const table = page.getByRole('region', { name: locale === 'zh-CN' ? '峰表，可滚动' : 'Peak table, scrollable', exact: true })
    await chart.focus()
    await page.keyboard.press('ArrowRight')
    await expect.poll(() => chart.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0)
    await page.keyboard.press('Tab')
    await expect(table).toBeFocused()
    expect(await table.evaluate((element) => getComputedStyle(element).outlineWidth)).toBe('2px')
    await table.hover()
    await page.mouse.wheel(0, 20000)
    await expect.poll(() => page.locator('#chemical-properties-test-host').evaluate((element) => element.scrollTop)).toBeGreaterThan(100)
    await page.locator('#chemical-properties-test-host').evaluate((element) => { element.scrollTop = element.scrollHeight })
    await expect(page.locator('.chemical-properties-result__peaks tbody tr').last()).toBeInViewport()
    await screenshot(page, `dense-narrow-${locale}`)
  }
  expect(await editorSnapshot(page)).toEqual(before)
  expect(errors).toEqual([])
})

test('07B-2a: a new molecule and locale replace all values on the same mounted component', async () => {
  const { page, errors } = await start()
  const before = await editorSnapshot(page)
  await render(page, viewSamples.benzene, 'zh-CN')
  await render(page, viewSamples.ethanol, 'en')
  const result = page.locator('.chemical-properties-result')
  await expect(result).toHaveAttribute('lang', 'en')
  await expect(result).toContainText('C2 H6 O')
  await expect(result).not.toContainText('C6 H6')
  await expect(result).not.toContainText('78.046950')
  expect(await result.textContent()).not.toMatch(/[\u3400-\u9fff]/)
  await checkPeaks(page, viewSamples.ethanol)
  await screenshot(page, 'ethanol-replacement-en')
  await page.evaluate(() => window.propertiesViewHandle.unmount())
  await expect(page.locator('.chemical-properties-result')).toHaveCount(0)
  expect(await editorSnapshot(page)).toEqual(before)
  expect(errors).toEqual([])
})
