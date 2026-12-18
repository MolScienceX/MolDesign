import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { UiLocale } from '../../shared/i18n'
import { ChemicalPropertiesResult } from '../../packages/core/src/components/dialogs/ChemicalPropertiesResult'
import type { ChemicalPropertiesReason, ChemicalPropertiesState } from '../../packages/core/src/ketcher/chemicalPropertiesRequest'
import type { CompositionReason } from '../../packages/core/src/ketcher/isotopeComposition'
import type { DistributionError } from '../../packages/core/src/services/check/isotopeDistribution'
import { viewSamples } from '../fixtures/chemicalPropertiesView'

type Ready = Extract<ChemicalPropertiesState, { status: 'ready' }>
type NotReady = Exclude<ChemicalPropertiesState, Ready>
type IdleReason = Extract<NotReady, { status: 'idle' }>['reason']
type Translation = Record<UiLocale, string>
const locales: UiLocale[] = ['zh-CN', 'en']

// Keep expected translations independent of the production catalog.
const idleMessages: Record<IdleReason, Translation> = {
  cancelled: { 'zh-CN': '计算已取消。', en: 'Calculation cancelled.' },
  'source-changed': { 'zh-CN': '图稿或选区已变化，请重新计算。', en: 'The document or selection changed. Calculate again.' },
  closed: { 'zh-CN': '结果已关闭。', en: 'Results closed.' },
}
const requestMessages: Record<ChemicalPropertiesReason, Translation> = {
  'editor-unavailable': { 'zh-CN': '编辑器暂不可用，请待图稿就绪后重新计算。', en: 'The editor is unavailable. Calculate again when the document is ready.' },
  'empty-structure': { 'zh-CN': '画布中没有可计算的分子。', en: 'There is no molecule to calculate on the canvas.' },
  'single-molecule-partial-selection': { 'zh-CN': '请取消选区或完整选中分子后再计算', en: 'Clear the selection or select the entire molecule before calculating.' },
  'molecule-selection-required': { 'zh-CN': '请先完整选中一个分子后再计算。', en: 'Select one entire molecule before calculating.' },
  'multiple-molecules-selected': { 'zh-CN': '请只完整选中一个分子，不要跨选其他分子。', en: 'Select only one entire molecule, without any part of another molecule.' },
  'unsupported-selection': { 'zh-CN': '当前选区包含不支持的对象，请只完整选中一个分子。', en: 'The selection contains unsupported objects. Select only one entire molecule.' },
  'stale-selection': { 'zh-CN': '选区已失效，请重新选择分子后计算。', en: 'The selection is out of date. Select the molecule again before calculating.' },
  'unsupported-composition': { 'zh-CN': '当前结构的组成无法可靠确定，不能计算基本属性。', en: 'The composition cannot be determined reliably; basic properties cannot be calculated.' },
  'invalid-structure': { 'zh-CN': '无法读取有效的分子结构，请检查图稿。', en: 'A valid molecular structure could not be read. Check the document.' },
  'properties-unavailable': { 'zh-CN': '暂时无法取得可靠的基本属性，请检查结构后重试。', en: 'Reliable basic properties are unavailable. Check the structure and try again.' },
  'composition-unavailable': { 'zh-CN': '无法可靠确定分子组成，不能显示计算结果。', en: 'The molecular composition cannot be determined reliably; results cannot be shown.' },
}
const compositionMessages: Record<CompositionReason, Translation> = {
  'invalid-ket': { 'zh-CN': '结构数据无效。', en: 'The structure data is invalid.' },
  'query-features': { 'zh-CN': '查询结构没有唯一确定的组成。', en: 'A query structure has no unique composition.' },
  'variable-composition': { 'zh-CN': '结构含可变组成。', en: 'The structure has a variable composition.' },
  reaction: { 'zh-CN': '不支持反应结构的分布计算。', en: 'Reaction structures are not supported.' },
  'unsupported-node': { 'zh-CN': '结构含不支持的对象。', en: 'The structure contains an unsupported object.' },
  'unsupported-atom': { 'zh-CN': '结构含不支持的原子或标签。', en: 'The structure contains an unsupported atom or label.' },
  'multiple-components': { 'zh-CN': '结构包含多个不相连的分子。', en: 'The structure contains multiple disconnected molecules.' },
  'invalid-valence': { 'zh-CN': '原子价态无法确认。', en: 'Atom valence could not be confirmed.' },
  'engine-error': { 'zh-CN': '暂时无法确认组成，请检查结构后重试。', en: 'The composition could not be confirmed. Check the structure and try again.' },
  'composition-mismatch': { 'zh-CN': '结构转换后的组成或同位素标记不一致。', en: 'The composition or isotope labels changed during structure conversion.' },
  'hydrogen-count-unresolved': { 'zh-CN': '无法可靠确定氢原子数量。', en: 'The hydrogen count could not be determined reliably.' },
}
const distributionMessages: Record<DistributionError, Translation> = {
  'empty-composition': { 'zh-CN': '没有可用于计算分布的原子。', en: 'There are no atoms for a distribution calculation.' },
  'unknown-composition': { 'zh-CN': '分子组成尚不明确。', en: 'The molecular composition is unknown.' },
  'non-neutral': { 'zh-CN': '目前只支持中性分子的质量分布。', en: 'Only neutral-molecule mass distributions are supported.' },
  'invalid-count': { 'zh-CN': '原子数量无效。', en: 'The atom count is invalid.' },
  'missing-isotope-data': { 'zh-CN': '当前离线数据缺少所需的同位素信息。', en: 'The offline dataset lacks the required isotope information.' },
  'invalid-isotope-data': { 'zh-CN': '所需的同位素数据不可用。', en: 'The required isotope data is unavailable.' },
  'invalid-options': { 'zh-CN': '分布计算参数不可用。', en: 'The distribution calculation settings are unavailable.' },
  'limit-exceeded': { 'zh-CN': '该分子超出当前离线分布的计算上限。', en: 'The molecule exceeds the current offline distribution calculation limit.' },
}
const labels = {
  'zh-CN': {
    title: '基本属性', basic: '常用属性',
    properties: ['化学式', '精确质量（单同位素）', '分子量（平均质量）', '元素质量百分比'],
    distribution: '同位素质量分布', unavailable: '同位素分布不可用',
    chart: '中性分子同位素棒图', peaks: '同位素峰表', peak: '峰',
    mass: '分子同位素质量（g/mol）', intensity: '相对强度（%）',
    chartDescription: '横轴为分子同位素质量（g/mol），纵轴为基峰相对强度（%）。完整峰值见下方峰表。',
    regions: ['棒图，可横向滚动', '峰表，可滚动'],
    notes: ['中性分子的质量分布，非离子 m/z', '基峰相对强度为 100%', '棒图使用未舍入数据，不合并相近峰'],
    tolerance: '计算合并容差', threshold: '计算强度阈值', omitted: '遗漏概率',
  },
  en: {
    title: 'Basic properties', basic: 'Common properties',
    properties: ['Chemical formula', 'Exact mass (monoisotopic)', 'Molecular weight (average mass)', 'Elemental mass percentages'],
    distribution: 'Isotope mass distribution', unavailable: 'Isotope distribution unavailable',
    chart: 'Neutral-molecule isotope stick chart', peaks: 'Isotope peak table', peak: 'Peak',
    mass: 'Molecular isotope mass (g/mol)', intensity: 'Relative intensity (%)',
    chartDescription: 'The horizontal axis is molecular isotope mass in g/mol; the vertical axis is intensity relative to the base peak in percent. All peak values are in the table below.',
    regions: ['Stick chart, horizontally scrollable', 'Peak table, scrollable'],
    notes: ['Neutral-molecule mass distribution, not ion m/z', 'the base peak has 100% relative intensity', 'The chart uses unrounded data without merging close peaks'],
    tolerance: 'Calculation merge tolerance', threshold: 'Calculation intensity threshold', omitted: 'Omitted probability',
  },
} satisfies Record<UiLocale, unknown>

const basicReferences = {
  benzene: ['C6 H6', '78.0469501 g/mol', '78.1139982 g/mol', 'C 92.26% H 7.74%'],
  bromine: ['C H2 Br2', '171.8523200 g/mol', '173.8349984 g/mol', 'C 6.91% H 1.16% Br 91.93%'],
  ethanol: ['C2 H6 O', '46.0418651 g/mol', '46.0689991 g/mol', 'C 52.14% H 13.13% O 34.73%'],
}
const diagnostics = {
  detail: 'PRIVATE_DETAIL C:/engine/private-input.ket',
  details: 'PRIVATE_DETAILS <script>internal()</script>',
  stack: 'PRIVATE_STACK Error: calculate\n at internalEngine (private.js:12:3)',
}

function entries<K extends string, V>(record: Record<K, V>): Array<[K, V]> {
  return Object.entries(record) as Array<[K, V]>
}
function render(state: ChemicalPropertiesState | null, locale: UiLocale): string {
  return renderToStaticMarkup(React.createElement(ChemicalPropertiesResult, { state, locale }))
}

// Strip markup before decoding so escaped engine text cannot become markup.
function decode(value: string): string {
  const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
  return value.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_whole, entity: string) => {
    if (entity.startsWith('#x')) return String.fromCodePoint(parseInt(entity.slice(2), 16))
    if (entity.startsWith('#')) return String.fromCodePoint(Number(entity.slice(1)))
    return named[entity]
  })
}
function text(html: string): string { return decode(html.replace(/<[^>]*>/g, '')) }
type Element = { attrs: Record<string, string>; body: string }
function attributes(source: string): Record<string, string> {
  return Object.fromEntries([...source.matchAll(/([\w:-]+)="([^"]*)"/g)].map((match) => [match[1], decode(match[2])]))
}
function elements(html: string, tag: string): Element[] {
  return [...html.matchAll(new RegExp(`<${tag}\\b([^>]*)>([\\s\\S]*?)</${tag}>`, 'g'))]
    .map((match) => ({ attrs: attributes(match[1]), body: match[2] }))
}
function byClass(html: string, tag: string, suffix: string): Element[] {
  return elements(html, tag).filter((element) => element.attrs.class?.split(' ').includes(`chemical-properties-result__${suffix}`))
}
function one(items: Element[]): Element {
  expect(items).toHaveLength(1)
  return items[0]
}
function table(html: string, kind: 'basic' | 'peaks'): Element {
  return one(byClass(html, 'table', kind))
}
function bodyRows(value: Element): Element[] {
  return elements(one(elements(value.body, 'tbody')).body, 'tr')
}
function numberAttribute(element: Element, name: string): number {
  expect(element.attrs, `missing ${name}`).toHaveProperty(name)
  const value = Number(element.attrs[name])
  expect(Number.isFinite(value), `${name} must be finite`).toBe(true)
  return value
}
function expectNoDiagnostics(html: string): void {
  expect(html).not.toMatch(/PRIVATE_DETAIL|PRIVATE_DETAILS|PRIVATE_STACK|private-input\.ket|private\.js/)
  expect(html).not.toMatch(/undefined|NaN|Infinity/)
}
function expectBasic(html: string, locale: UiLocale, values: string[]): void {
  const basic = table(html, 'basic')
  expect(text(one(elements(basic.body, 'caption')).body)).toBe(labels[locale].basic)
  const rows = bodyRows(basic)
  expect(rows).toHaveLength(4)
  expect(rows.map((row) => text(one(elements(row.body, 'th')).body))).toEqual(labels[locale].properties)
  expect(rows.map((row) => text(one(elements(row.body, 'td')).body))).toEqual(values)
  for (const row of rows) expect(one(elements(row.body, 'th')).attrs.scope).toBe('row')
}
function expectNoPeaks(html: string): void {
  expect(html).not.toMatch(/<svg\b|<line\b|data-peak-index=|chemical-properties-result__(?:chart|peaks|stick)/)
  expect(html).not.toContain('78.04695019338')
  expect(html).not.toContain('79.05030502845')
}
function expectEmpty(html: string, locale: UiLocale, message: string, loading = false): void {
  expect(html).not.toMatch(/<table\b|<t[dh]\b/)
  expectNoPeaks(html)
  for (const value of basicReferences.benzene) expect(html).not.toContain(value)
  const section = one(elements(html, 'section'))
  expect(section.attrs.lang).toBe(locale)
  expect(section.attrs['aria-label']).toBe(labels[locale].title)
  expect(section.attrs['aria-busy']).toBe(String(loading))
  const status = one(elements(html, 'p'))
  expect(status.attrs.role).toBe('status')
  expect(text(status.body)).toBe(message)
  expectNoDiagnostics(html)
}
function renderNotReady(state: NotReady, locale: UiLocale): string {
  // Extra stale payload catches rendering previous values despite an invalid status.
  const withStalePayload = { ...viewSamples.benzene, ...state, ...diagnostics }
  expect(JSON.stringify(withStalePayload)).toContain('PRIVATE_STACK')
  return render(withStalePayload, locale)
}
function successfulDistribution(state: Ready) {
  if (state.distribution.status !== 'ok') throw new Error('Expected a successful view fixture')
  return state.distribution
}
function readPeaks(html: string) {
  return bodyRows(table(html, 'peaks')).map((row) => {
    const cells = elements(row.body, 'td')
    expect(cells).toHaveLength(2)
    const massTitle = cells[0].attrs.title
    const intensityTitle = cells[1].attrs.title
    expect(massTitle).toMatch(/^\d+(?:\.\d+)?(?:e[+-]?\d+)? g\/mol$/)
    expect(intensityTitle).toMatch(/^\d+(?:\.\d+)?(?:e[+-]?\d+)?%$/)
    return {
      index: Number(text(one(elements(row.body, 'th')).body)),
      mass: Number(massTitle.slice(0, -6)), intensity: Number(intensityTitle.slice(0, -1)),
      massLabel: text(cells[0].body), intensityLabel: text(cells[1].body),
    }
  })
}
function expectGeometry(html: string, state: Ready, locale: UiLocale): void {
  const { peaks } = successfulDistribution(state)
  const svg = one(elements(html, 'svg'))
  expect(svg.attrs.viewBox).toBe('0 0 680 272')
  expect(svg.attrs.role).toBe('img')
  const title = one(elements(svg.body, 'title').filter((element) => element.attrs.id !== undefined))
  const description = one(elements(svg.body, 'desc'))
  expect(svg.attrs['aria-labelledby']).toBe(title.attrs.id)
  expect(svg.attrs['aria-describedby']).toBe(description.attrs.id)
  expect(text(title.body)).toBe(labels[locale].chart)
  expect(text(description.body)).toBe(labels[locale].chartDescription)
  const sticks = byClass(svg.body, 'line', 'stick')
  const rows = readPeaks(html)
  expect(peaks.length).toBeGreaterThan(0)
  expect(sticks).toHaveLength(peaks.length)
  expect(rows).toHaveLength(peaks.length)
  const minimum = Math.min(...peaks.map((peak) => peak.mass))
  const maximum = Math.max(...peaks.map((peak) => peak.mass))
  const padding = maximum === minimum ? 0.5 : (maximum - minimum) * 0.04
  const left = minimum - padding
  const right = maximum + padding
  peaks.forEach((peak, index) => {
    const stick = sticks[index]
    const row = rows[index]
    // Assert real drawing attributes, not merely data-peak-index or tooltips.
    const x = 76 + (peak.mass - left) * 544 / (right - left)
    expect(numberAttribute(stick, 'x1')).toBeCloseTo(x, 9)
    expect(numberAttribute(stick, 'x2')).toBeCloseTo(x, 9)
    expect(numberAttribute(stick, 'y1')).toBe(204)
    expect(numberAttribute(stick, 'y2')).toBeCloseTo(204 - 1.64 * peak.relativeIntensity, 9)
    expect(text(one(elements(stick.body, 'title')).body))
      .toBe(`${labels[locale].peak} ${index + 1}: ${peak.mass} g/mol; ${peak.relativeIntensity}%`)
    expect(row.index).toBe(index + 1)
    expect(row.mass).toBe(peak.mass)
    expect(row.intensity).toBe(peak.relativeIntensity)
    expect(row.massLabel).toMatch(/^\d+\.\d{6,}$/)
    expect(Math.abs(Number(row.massLabel) - peak.mass)).toBeLessThanOrEqual(0.000000500001)
    expect(row.intensityLabel).toMatch(/^\d+(?:\.\d{1,6})?(?:e[+-]?\d+)?%$/)
    expect(Math.abs(Number(row.intensityLabel.slice(0, -1)) - peak.relativeIntensity)).toBeLessThanOrEqual(0.000000500001)
    // The visible table value and the rendered height must also agree to display precision.
    expect(Math.abs((204 - numberAttribute(stick, 'y2')) / 1.64 - Number(row.intensityLabel.slice(0, -1))))
      .toBeLessThanOrEqual(0.000000500001)
  })
  const peakTable = table(html, 'peaks')
  expect(text(one(elements(peakTable.body, 'caption')).body)).toBe(`${labels[locale].peaks} (${peaks.length})`)
  const headings = elements(one(elements(peakTable.body, 'thead')).body, 'th')
  expect(headings.map((heading) => text(heading.body))).toEqual([labels[locale].peak, labels[locale].mass, labels[locale].intensity])
  expect(headings.every((heading) => heading.attrs.scope === 'col')).toBe(true)
  expect(byClass(svg.body, 'text', 'axis-label').map((element) => text(element.body)))
    .toEqual([labels[locale].mass, labels[locale].intensity])
  const grid = byClass(svg.body, 'g', 'grid')
  expect(grid).toHaveLength(3)
  grid.forEach((group, index) => {
    const line = one(elements(group.body, 'line'))
    expect(numberAttribute(line, 'x1')).toBe(76)
    expect(numberAttribute(line, 'x2')).toBe(620)
    expect(numberAttribute(line, 'y1')).toBe(204 - 82 * index)
    expect(numberAttribute(line, 'y2')).toBe(204 - 82 * index)
    expect(text(one(elements(group.body, 'text')).body)).toBe(String(index * 50))
  })
  const ticks = byClass(svg.body, 'g', 'tick')
  expect(ticks).toHaveLength(3)
  ticks.forEach((tick, index) => {
    const line = one(elements(tick.body, 'line'))
    const label = one(elements(tick.body, 'text'))
    expect(numberAttribute(line, 'x1')).toBeCloseTo(76 + 272 * index, 5)
    expect(numberAttribute(line, 'x2')).toBeCloseTo(76 + 272 * index, 5)
    expect(numberAttribute(line, 'y1')).toBe(204)
    expect(numberAttribute(line, 'y2')).toBe(210)
    expect(numberAttribute(label, 'x')).toBeCloseTo(76 + 272 * index, 5)
    expect(Math.abs(Number(text(label.body)) - (left + (right - left) * index / 2))).toBeLessThanOrEqual(0.000000500001)
  })
  expectNoDiagnostics(html)
}
function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    Object.values(value).forEach(deepFreeze)
    Object.freeze(value)
  }
  return value
}

for (const locale of locales) {
  describe(`ChemicalPropertiesResult SSR (${locale})`, () => {
    it.each(entries(basicReferences))('%s shows exactly four engine properties, g/mol units and elemental percentages', (name, values) => {
      const html = render(viewSamples[name], locale)
      expectBasic(html, locale, values)
      expect(elements(html, 'table')).toHaveLength(2)
      for (const note of labels[locale].notes) expect(text(html)).toContain(note)
      expect(text(html)).not.toContain('%%')
      if (locale === 'en') expect(text(html)).not.toMatch(/[\u3400-\u9fff]/)
    })

    it('keeps numeric and string engine precision (including trailing zeroes), without a fifth property', () => {
      const properties = { ...viewSamples.benzene.properties,
        'monoisotopic-mass': 78.04695019338124, 'molecular-weight': '78.113998200000',
        'mass-composition': 'C 92.260000% H 7.740000 %', 'most-abundant-mass': 'FORBIDDEN_FIFTH_PROPERTY' }
      const html = render({ ...viewSamples.benzene, properties }, locale)
      expectBasic(html, locale, ['C6 H6', '78.04695019338124 g/mol', '78.113998200000 g/mol', 'C 92.260000% H 7.740000%'])
      expect(html).not.toContain('FORBIDDEN_FIFTH_PROPERTY')
      expect(html).not.toContain('%%')
    })

    it('null renders only the localized empty status, even after rendering a ready result', () => {
      expectBasic(render(viewSamples.benzene, locale), locale, basicReferences.benzene)
      expectEmpty(render(null, locale), locale, locale === 'en' ? 'No calculation result yet.' : '尚无计算结果。')
    })
    it('loading renders only a busy status, ignoring stale properties and peaks', () => {
      const html = renderNotReady({ status: 'loading', requestId: 2, target: { ...viewSamples.benzene.target, ...diagnostics } }, locale)
      expectEmpty(html, locale, locale === 'en' ? 'Calculating basic properties…' : '正在计算基本属性…', true)
    })
    it.each(entries(idleMessages))('idle %s has a localized message and no old result', (reason, expected) => {
      expectEmpty(renderNotReady({ status: 'idle', reason }, locale), locale, expected[locale])
    })
    it.each(entries(requestMessages))('request failure %s has a localized message and no old result or diagnostics', (reason, expected) => {
      const source = { ...viewSamples.benzene.target, ...diagnostics }
      expectEmpty(renderNotReady({ status: 'unavailable', requestId: 2, reason, source }, locale), locale, expected[locale])
    })
    it.each(entries(compositionMessages))('composition failure %s appends the precise localized reason, never raw detail', (compositionReason, expected) => {
      const html = renderNotReady({ status: 'unavailable', requestId: 2, reason: 'composition-unavailable', compositionReason }, locale)
      expectEmpty(html, locale, `${requestMessages['composition-unavailable'][locale]} ${expected[locale]}`)
    })
    it('does not append an unrelated composition reason to a different request failure', () => {
      const html = renderNotReady({ status: 'unavailable', requestId: 2, reason: 'properties-unavailable', compositionReason: 'engine-error' }, locale)
      expectEmpty(html, locale, requestMessages['properties-unavailable'][locale])
    })
    it.each(entries(distributionMessages))('distribution failure %s preserves four properties but no chart or peak table', (reason, expected) => {
      // Retain stale peaks deliberately to catch gating on peaks rather than status.
      const distribution = { ...successfulDistribution(viewSamples.benzene), ...diagnostics, status: 'unavailable' as const, reason }
      const html = render({ ...viewSamples.benzene, distribution, ...diagnostics }, locale)
      expectBasic(html, locale, basicReferences.benzene)
      expect(elements(html, 'table')).toHaveLength(1)
      expectNoPeaks(html)
      expect(text(one(elements(html, 'h3')).body)).toBe(labels[locale].distribution)
      const status = one(elements(html, 'p').filter((element) => element.attrs.role === 'status'))
      expect(text(one(elements(status.body, 'strong')).body)).toBe(labels[locale].unavailable)
      expect(text(status.body)).toBe(`${labels[locale].unavailable}${expected[locale]}`)
      expectNoDiagnostics(html)
    })

    it.each(entries(viewSamples))('%s draws EVERY unrounded mass/intensity with matching table values and real linear SVG coordinates', (_name, state) => {
      expectGeometry(render(state, locale), state, locale)
    })

    it('independently identifies benzene M = 78.04695019338 at 100% and the C13 peak at 79.05030502845', () => {
      const html = render(viewSamples.benzene, locale)
      const rows = readPeaks(html)
      expect(rows[0].mass).toBeCloseTo(78.04695019338, 10)
      expect(rows[0].intensity).toBe(100)
      expect(rows[0].massLabel).toBe('78.046950')
      expect(rows[0].intensityLabel).toBe('100%')
      const carbon13 = rows.filter((row) => Math.abs(row.mass - 79.05030502845) < 1e-9)
      expect(carbon13).toHaveLength(1)
      expect(carbon13[0].massLabel).toBe('79.050305')
      // Six independent substitution sites and reference natural C abundances.
      expect(carbon13[0].intensity).toBeCloseTo(6 * 0.0107 / 0.9893 * 100, 9)
      const sticks = byClass(html, 'line', 'stick')
      expect(numberAttribute(sticks[0], 'y2')).toBe(40)
      expect(numberAttribute(sticks[carbon13[0].index - 1], 'y2')).toBeCloseTo(204 - 1.64 * (6 * 0.0107 / 0.9893 * 100), 8)
    })

    it('independently identifies CH2Br2 base peak 173.85027736446, NOT the lightest 171.85232526446 peak', () => {
      const html = render(viewSamples.bromine, locale)
      const rows = readPeaks(html)
      const base = rows.filter((row) => row.intensity === 100)
      expect(base).toHaveLength(1)
      expect(base[0].mass).toBeCloseTo(173.85027736446, 10)
      expect(base[0].massLabel).toBe('173.850277')
      expect(base[0].intensityLabel).toBe('100%')
      expect(base[0].index).toBeGreaterThan(1)
      expect(rows[0].mass).toBeCloseTo(171.85232526446, 10)
      expect(rows[0].massLabel).toBe('171.852325')
      expect(rows[0].intensity).toBeCloseTo(51.3993, 4)
      expect(Number(rows[0].intensityLabel.slice(0, -1))).toBeCloseTo(51.3993, 4)
      const sticks = byClass(html, 'line', 'stick')
      expect(numberAttribute(sticks[base[0].index - 1], 'y2')).toBe(40)
      expect(numberAttribute(sticks[0], 'y2')).toBeCloseTo(204 - 1.64 * 51.3993, 4)
      expect(numberAttribute(sticks[0], 'y2')).toBeGreaterThan(100)
    })

    it('centers the synthetic single peak at x=348 with a +/-0.5 g/mol domain', () => {
      const html = render(viewSamples.single, locale)
      const stick = one(byClass(html, 'line', 'stick'))
      expect(numberAttribute(stick, 'x1')).toBe(348)
      expect(numberAttribute(stick, 'x2')).toBe(348)
      expect(numberAttribute(stick, 'y1')).toBe(204)
      expect(numberAttribute(stick, 'y2')).toBe(40)
      expect(byClass(html, 'g', 'tick').map((tick) => text(one(elements(tick.body, 'text')).body)))
        .toEqual(['77.546950', '78.046950', '78.546950'])
      expect(readPeaks(html)).toHaveLength(1)
    })

    it('retains all 240 synthetic dense peaks despite six-decimal collisions, with distinct visible mass labels and x coordinates', () => {
      const peaks = successfulDistribution(viewSamples.dense).peaks
      expect(new Set(peaks.map((peak) => peak.mass.toFixed(6))).size).toBeLessThan(peaks.length)
      const html = render(viewSamples.dense, locale)
      const rows = readPeaks(html)
      const sticks = byClass(html, 'line', 'stick')
      expect(rows).toHaveLength(240)
      expect(sticks).toHaveLength(240)
      expect(new Set(rows.map((row) => row.massLabel)).size).toBe(240)
      expect(new Set(sticks.map((stick) => stick.attrs.x1)).size).toBe(240)
      rows.forEach((row, index) => {
        expect(row.massLabel).toMatch(/^100\.\d{8,}$/)
        expect(Number(row.massLabel)).toBeCloseTo(peaks[index].mass, 10)
        expect(row.intensity).toBe(index === 120 ? 100 : 1 + index % 79)
        if (index > 0) expect(numberAttribute(sticks[index], 'x1')).toBeGreaterThan(numberAttribute(sticks[index - 1], 'x1'))
      })
    })

    it('renders zero and tiny synthetic intensities distinctly, and gives tolerance/threshold/omitted probability correct units', () => {
      const distribution = { ...successfulDistribution(viewSamples.single),
        peaks: [
          { mass: 10, probability: 1, relativeIntensity: 100 },
          { mass: 11, probability: 0, relativeIntensity: 0 },
          { mass: 12, probability: 1.23456789e-11, relativeIntensity: 1.23456789e-9 },
        ], mergeToleranceDa: 0.000001, minRelativeIntensity: 1e-9, omittedProbability: 0.00123456789 }
      const state: Ready = { ...viewSamples.single, distribution }
      const html = render(state, locale)
      expectGeometry(html, state, locale)
      expect(readPeaks(html).map((row) => row.intensityLabel)).toEqual(['100%', '0%', '1.234568e-9%'])
      expect(text(html)).toContain(`${labels[locale].tolerance}: 0.000001 g/mol`)
      expect(text(html)).toContain(`${labels[locale].threshold}: 1.000000e-9%`)
      expect(text(html)).toContain(`${labels[locale].omitted}: 0.123457%`)
    })

    it('escapes engine text rather than injecting elements, while retaining readable formula/composition content', () => {
      const gross = 'C6 H6 <script>alert("engine")</script> & \'quoted\''
      const composition = 'C 92.26 H 7.74 <img src=x onerror="engine()"> & more'
      const state: Ready = { ...viewSamples.benzene,
        properties: { ...viewSamples.benzene.properties, gross, 'mass-composition': composition } }
      const html = render(state, locale)
      expectBasic(html, locale, [gross, '78.0469501 g/mol', '78.1139982 g/mol', 'C 92.26% H 7.74% <img src=x onerror="engine()"> & more'])
      expect(html).not.toMatch(/<script\b|<img\b/)
      expect(html).toContain('&lt;script&gt;')
      expect(html).toContain('&amp;')
      expect(html).toContain('&quot;engine&quot;')
      expectGeometry(html, state, locale)
    })
  })
}

describe('ChemicalPropertiesResult SSR isolation', () => {
  it.each(entries(viewSamples))('%s renders both locales without mutating any nested input or reordering peaks', (_name, original) => {
    const before = structuredClone(original)
    const state = deepFreeze(structuredClone(original))
    render(state, 'zh-CN')
    render(state, 'en')
    expect(state).toEqual(before)
    expect(original).toEqual(before)
  })

  it('uses unique local useId references and independent locales in two components within one SSR tree', () => {
    const html = renderToStaticMarkup(React.createElement(React.Fragment, null,
      React.createElement('article', null, React.createElement(ChemicalPropertiesResult, { state: viewSamples.benzene, locale: 'zh-CN' })),
      React.createElement('article', null, React.createElement(ChemicalPropertiesResult, { state: viewSamples.ethanol, locale: 'en' })),
    ))
    const articles = elements(html, 'article')
    expect(articles).toHaveLength(2)
    const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => decode(match[1]))
    expect(ids).toHaveLength(6)
    expect(new Set(ids).size).toBe(ids.length)
    articles.forEach((article, index) => {
      const locale = locales[index]
      const basic = index === 0 ? basicReferences.benzene : basicReferences.ethanol
      expectBasic(article.body, locale, basic)
      const root = attributes(article.body.match(/^<section\b([^>]*)>/)![1])
      expect(root.lang).toBe(locale)
      expect(root['aria-label']).toBe(labels[locale].title)
      const heading = one(elements(article.body, 'h3'))
      expect(text(heading.body)).toBe(labels[locale].distribution)
      expect(article.body).toContain(`aria-labelledby="${heading.attrs.id}"`)
      const svg = one(elements(article.body, 'svg'))
      const title = one(elements(svg.body, 'title').filter((element) => element.attrs.id !== undefined))
      const desc = one(elements(svg.body, 'desc'))
      expect(svg.attrs['aria-labelledby']).toBe(title.attrs.id)
      expect(svg.attrs['aria-describedby']).toBe(desc.attrs.id)
      expect(text(title.body)).toBe(labels[locale].chart)
      expect(text(desc.body)).toBe(labels[locale].chartDescription)
      const localIds = [...article.body.matchAll(/\sid="([^"]+)"/g)].map((match) => decode(match[1]))
      const references = [...article.body.matchAll(/\saria-(?:labelledby|describedby)="([^"]+)"/g)]
        .flatMap((match) => decode(match[1]).split(/\s+/))
      expect(references).toHaveLength(3)
      for (const reference of references) expect(localIds).toContain(reference)
      const regions = elements(article.body, 'div').filter((element) => element.attrs.role === 'region')
      expect(regions.map((region) => region.attrs['aria-label'])).toEqual(labels[locale].regions)
      expect(regions.map((region) => region.attrs.tabindex)).toEqual(['0', '0'])
    })
    expect(text(articles[1].body)).not.toMatch(/[\u3400-\u9fff]/)
  })
})
