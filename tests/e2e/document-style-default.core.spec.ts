import { copyFile, mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { buildMoldContainer } from '../../packages/core/src/services/document/mold/moldContainer'
import { closeApps, launchApp, waitForTabEditor, continueFromSavedCopy, isBrowser } from './helpers'
import {
  ACS_1996, LEGACY_FALLBACK, VERIFICATION_KET,
  absoluteCoordinates, activateTab, canvasSvg, closeStyleViewer, engineOptions, evidencePath, exportSvg, loadAcsPreset,
  loadVerificationStructure, measureCanvas, measurePreview, measurePreviewAtFullSize, measureSvgFile, metricsOf, newDocumentTab, openFile,
  openStyleSettings, physicalOf, saveMold, screenshotEvidence, sha256, storedKet, storedStyle, structureFingerprint,
  svgInkMargins, tabStates, writeEvidence,
  type EngineOptions, type PhysicalMetrics, type RawSvg, type StyleMetrics,
} from './helpers/documentStyle'
import {
  canvasLabelBoxes, contentMargins, firstLabelMeasurements, geometryDeviation, labelGeometry, loadLabelSample, recordFirstLabelMeasurements,
} from './helpers/labelGeometry'

test.afterEach(async () => {
  await closeStyleViewer()
  await closeApps()
})

test.describe.configure({ timeout: 180_000 })

interface Surface { metrics: StyleMetrics; physical: PhysicalMetrics; raw: RawSvg }
interface DocumentRecord { options: EngineOptions; canvas: Surface; preview: Surface; exported: Surface; title: string }
interface DocumentState { options: EngineOptions; metrics: StyleMetrics; coordinates: string; fingerprint: string; title: string; saved: string; tabs: Awaited<ReturnType<typeof tabStates>> }

const surface = (raw: RawSvg, kind: 'canvas' | 'preview' | 'export'): Surface => {
  const metrics = metricsOf(raw)
  return { metrics, physical: physicalOf(raw, metrics, kind), raw }
}

/** 记录当前图稿的引擎选项，以及预览、画布和导出 SVG 的实测值；截图和 SVG 写入证据目录。 */
async function recordDocument(page: Page, app: ElectronApplication | undefined, label: string): Promise<DocumentRecord> {
  const options = await engineOptions(page)
  const canvas = surface(await measureCanvas(page), 'canvas')
  await screenshotEvidence(page, `${label}-canvas.png`)
  const dialog = await openStyleSettings(page)
  const preview = surface(await measurePreview(page), 'preview')
  await screenshotEvidence(dialog, `${label}-preview.png`)
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  const file = evidencePath(`${label}-export.svg`)
  await exportSvg(page, app, file)
  const exported = surface(await measureSvgFile(file, evidencePath(`${label}-export.png`)), 'export')
  return { options, canvas, preview, exported, title: await page.title() }
}

async function documentState(page: Page): Promise<DocumentState> {
  return {
    options: await engineOptions(page),
    metrics: metricsOf(await measureCanvas(page)),
    coordinates: await absoluteCoordinates(page),
    fingerprint: await structureFingerprint(page),
    title: await page.title(),
    saved: await page.getByTestId('document-state').innerText(),
    tabs: await tabStates(page),
  }
}

/** 三处输出同一比例下的键长、线宽、字号和双键间距比例。预览渲染的是固定示例，自动适配只改 viewBox 倍率。 */
const comparable = ({ metrics }: Surface) => ({
  bondLength: metrics.bondLength,
  lineWidth: metrics.lineWidth,
  fontSize: metrics.fontSize,
  subFontSize: metrics.subFontSize,
  fontFamily: metrics.fontFamily,
  doubleSpacingRatio: metrics.ratios.doubleSpacing,
})

/** 楔键、虚楔键和链角只有验证结构里才有：画布与导出 SVG 对照。 */
const stereoComparable = ({ metrics }: Surface) => ({
  wedgeWidth: metrics.wedgeWidth,
  hashCount: metrics.hashCount,
  hashWidest: metrics.hashWidest,
  chainAngle: metrics.chainAngle,
})


function expectAcsOutput(record: DocumentRecord): void {
  expect(record.options.style).toMatchObject(ACS_1996)
  for (const item of [record.canvas, record.exported]) {
    expect(item.metrics.bondLength).toBe(record.options.derived.microModeScale)
    expect(item.metrics.singleBondLengths.every((length) => length === item.metrics.bondLength)).toBe(true)
    expect(item.metrics.lineWidth).toBe(record.options.strokeWidth)
    expect(item.metrics.lineWidths).toEqual([item.metrics.lineWidth])
    expect(item.metrics.bondLength).toBe(19.2)
    expect(item.metrics.fontSize).toBeCloseTo(13.3333, 3)
    expect(item.metrics.subFontSize).toBeCloseTo(13.3333, 3)
    expect(item.metrics.fontFamily).toMatch(/Arial/)
    expect(item.raw.arialAvailable).toBe(true)
    expect(item.metrics.ratios.doubleSpacing).toBeCloseTo(ACS_1996.bondSpacing / 100, 3)
    expect(item.metrics.chainAngle).toBeCloseTo(120, 1)
    expect(item.physical.bondLengthPt).toBeCloseTo(ACS_1996.bondLength, 3)
    expect(item.physical.lineWidthPt).toBeCloseTo(ACS_1996.bondThickness, 3)
    expect(item.physical.fontSizePt!).toBeCloseTo(ACS_1996.fontsz, 3)
  }
  expect(comparable(record.exported)).toEqual(comparable(record.canvas))
  expect(comparable(record.preview)).toEqual(comparable(record.canvas))
  expect(record.preview.physical.lineWidthPt).toBeCloseTo(ACS_1996.bondThickness, 3)
  expect(stereoComparable(record.exported)).toEqual(stereoComparable(record.canvas))
  expect(record.exported.physical.pxPerUnit).toBe(1)
}

function expectClean(state: DocumentState, name: string, label: string): void {
  expect(state.title, `${label}的标题`).toBe(`${name} - 分子设计（MolDesign）`)
  expect(state.saved, `${label}的保存状态`).toBe('文档已保存')
  expect(state.tabs.find((tab) => tab.selected), `${label}的标签`).toEqual({ name, dirty: false, selected: true })
}

const toasts = (page: Page) => page.locator('[data-testid="toast"]').allInnerTexts()
// Web 上保存是发起一次下载，会留一条「已发起…副本下载」的提示。电脑快的时候重开那一刻它还没消失，它不是重开产生的提示。
const reopenNotices = async (page: Page) => (await toasts(page)).filter((text) => !text.includes('副本下载'))

async function closeAllTabs(page: Page): Promise<void> {
  await page.locator('.document-tab').first().locator('.document-tab-name').click({ button: 'right' })
  await page.getByTestId('tab-context-menu').getByRole('button', { name: '关闭全部' }).click()
  await expect(page.locator('.document-tab')).toHaveCount(1)
  await waitForTabEditor(page, page.getByRole('tab').first())
}

/** 等样式落到画布上再读数；等不到也继续，让后面的记录和断言说明实际状态。 */
async function waitForBondLength(page: Page, bondLength: number): Promise<void> {
  await expect.poll(async () => (await engineOptions(page)).style.bondLength, { timeout: 8_000 }).toBe(bondLength).catch(() => undefined)
}

const oldMeta = {
  documentId: '9f2c7a1e-3b4d-4e5f-8a9b-1c2d3e4f5a6b', created: '2026-11-01T12:00:00.000Z',
  modified: '2026-11-01T12:00:00.000Z', appVersion: '1.9.0', ketcherVersion: '3.18.0', omitted: [],
}

/** 带自定义样式的旧稿：每个字段都与 ACS 1996 和兼容回退不同。 */
const CUSTOM_STYLE = {
  bondLength: 30, bondLengthUnit: 'px', bondThickness: 3, bondThicknessUnit: 'px', bondSpacing: 22,
  fontsz: 18, fontszUnit: 'px', fontszsub: 12, fontszsubUnit: 'px',
} as const

/** 只存了线宽的旧稿：键长、字号等缺失字段走兼容回退。 */
const PARTIAL_STYLE = { bondThickness: 3, bondThicknessUnit: 'px' } as const

/** 本单之前显式载入 ACS 1996 后保存的图稿：参数与 ACS 相同，没有预设标记。 */
const UNMARKED_ACS_STYLE = { ...ACS_1996, atomColoring: false, imageResolution: '600', showStereoFlags: false } as const

async function writeOldDocument(name: string, style?: Record<string, unknown>): Promise<string> {
  const file = test.info().outputPath('samples', name)
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, buildMoldContainer({ ket: VERIFICATION_KET, svg: '<svg xmlns="http://www.w3.org/2000/svg"/>', meta: oldMeta, style }))
  return file
}

test('全新配置下首稿、加号新稿与显式载入 ACS 1996 的图稿一致', async () => {
  const { app, page } = await launchApp()
  const records: Record<string, DocumentRecord> = {}
  const stored: Record<string, Record<string, unknown> | undefined> = {}
  const blank: Record<string, EngineOptions> = {}

  blank.first = await engineOptions(page)
  await loadVerificationStructure(page)
  records.first = await recordDocument(page, app, 'first')
  const firstFile = test.info().outputPath('first.mold')
  await saveMold(page, app, firstFile)
  stored.first = await storedStyle(firstFile)

  await newDocumentTab(page)
  blank.second = await engineOptions(page)
  await loadVerificationStructure(page)
  records.second = await recordDocument(page, app, 'second')
  const secondFile = test.info().outputPath('second.mold')
  await saveMold(page, app, secondFile)
  stored.second = await storedStyle(secondFile)

  await newDocumentTab(page)
  blank.explicit = await engineOptions(page)
  const dialog = await openStyleSettings(page)
  await loadAcsPreset(dialog)
  const draftPreview = surface(await measurePreview(page), 'preview')
  await screenshotEvidence(dialog, 'explicit-acs-draft-preview.png')
  await dialog.getByTestId('apply-settings').click()
  await expect(dialog).toHaveCount(0)
  await waitForBondLength(page, ACS_1996.bondLength)
  await loadVerificationStructure(page)
  records.explicit = await recordDocument(page, app, 'explicit-acs')
  const explicitFile = test.info().outputPath('explicit-acs.mold')
  await saveMold(page, app, explicitFile)
  stored.explicit = await storedStyle(explicitFile)

  await writeEvidence('entries.json', { blank, records, stored, draftPreview })
  await writeEvidence('entries-summary.json', Object.fromEntries(Object.entries(records).map(([name, record]) => [name, {
    blankStyle: blank[name].style,
    style: record.options.style,
    derived: record.options.derived,
    zoom: record.options.zoom,
    canvas: { ...comparable(record.canvas), ...stereoComparable(record.canvas), wedgeLength: record.canvas.metrics.wedgeLength, hashStep: record.canvas.metrics.hashStep, physical: record.canvas.physical, viewBox: record.canvas.raw.viewBox, client: record.canvas.raw.client },
    preview: { ...comparable(record.preview), physical: record.preview.physical, viewBox: record.preview.raw.viewBox, client: record.preview.raw.client },
    exported: { ...comparable(record.exported), ...stereoComparable(record.exported), wedgeLength: record.exported.metrics.wedgeLength, hashStep: record.exported.metrics.hashStep, physical: record.exported.physical, viewBox: record.exported.raw.viewBox, width: record.exported.raw.widthAttr, height: record.exported.raw.heightAttr },
    stored: stored[name],
  }])))

  expect(blank.first.style, '首次启动的空白稿').toMatchObject(ACS_1996)
  expect(blank.second.style, '加号新建的空白稿').toMatchObject(ACS_1996)
  expectAcsOutput(records.first)
  expectAcsOutput(records.second)
  expectAcsOutput(records.explicit)
  for (const name of ['first', 'second'] as const) {
    expect(records[name].options.style).toEqual(records.explicit.options.style)
    expect(records[name].options.derived).toEqual(records.explicit.options.derived)
    expect(records[name].canvas.metrics).toEqual(records.explicit.canvas.metrics)
    expect(records[name].exported.metrics).toEqual(records.explicit.exported.metrics)
    expect(records[name].preview.metrics).toEqual(records.explicit.preview.metrics)
    expect(stored[name]).toMatchObject(ACS_1996)
    expect(stored[name]).toMatchObject({ showStereoFlags: false })
  }
  expect(stored.explicit).toMatchObject(ACS_1996)
  expect(comparable(draftPreview)).toEqual(comparable(records.explicit.canvas))
})

async function setNumber(dialog: Locator, name: string, value: string): Promise<void> {
  const input = dialog.getByRole('spinbutton', { name, exact: true })
  await input.fill(value)
  await expect(input).toHaveValue(value)
}

test('有用户默认样式时，新稿、关闭全部后的空白稿和重启后的首稿都优先采用', async () => {
  let { app, page } = await launchApp()
  const userDefault = { bondLength: 30, bondLengthUnit: 'px', bondThickness: 3, bondThicknessUnit: 'px', fontsz: 16, fontszUnit: 'px', fontszsub: 12, fontszsubUnit: 'px', bondSpacing: 22 }
  const expected = { bondLength: 30, lineWidth: 3, fontSize: 16, subFontSize: 12, doubleSpacingRatio: 0.22 }
  const measured = (item: Surface) => ({
    bondLength: item.metrics.bondLength, lineWidth: item.metrics.lineWidth, fontSize: item.metrics.fontSize,
    subFontSize: item.metrics.subFontSize, doubleSpacingRatio: item.metrics.ratios.doubleSpacing,
  })

  const before = await engineOptions(page)
  const dialog = await openStyleSettings(page)
  await dialog.getByRole('combobox', { name: '键长单位' }).selectOption('px')
  await setNumber(dialog, '键长', '30')
  await dialog.getByRole('combobox', { name: '线宽单位' }).selectOption('px')
  await setNumber(dialog, '键线宽', '3')
  await dialog.getByRole('combobox', { name: '字号单位' }).selectOption('px')
  await setNumber(dialog, '字号', '16')
  await dialog.getByRole('combobox', { name: '上下标单位' }).selectOption('px')
  await setNumber(dialog, '上下标字号', '12')
  await setNumber(dialog, '键间距（键长 %）', '22')
  await dialog.getByRole('button', { name: '设为默认', exact: true }).click()
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  const currentAfterCancel = await engineOptions(page)

  await newDocumentTab(page)
  await waitForBondLength(page, 30)
  const plusBlank = await engineOptions(page)
  await closeAllTabs(page)
  await waitForBondLength(page, 30)
  const afterCloseAll = await engineOptions(page)

  if (app) {
    await closeApps()
    ;({ app, page } = await launchApp())
  } else {
    await page.reload()
    await expect(page.getByTestId('editor-status')).toHaveText('分子结构编辑器已就绪', { timeout: 45_000 })
  }
  await waitForBondLength(page, 30)
  const restartBlank = await engineOptions(page)
  await loadVerificationStructure(page)
  const canvas = surface(await measureCanvas(page), 'canvas')
  await screenshotEvidence(page, 'user-default-canvas.png')
  const svgFile = evidencePath('user-default-export.svg')
  await exportSvg(page, app, svgFile)
  const exported = surface(await measureSvgFile(svgFile, evidencePath('user-default-export.png')), 'export')
  const saved = test.info().outputPath('user-default.mold')
  await saveMold(page, app, saved)
  const stored = await storedStyle(saved)
  await writeEvidence('user-default.json', { userDefault, before, currentAfterCancel, plusBlank, afterCloseAll, restartBlank, restart: { canvas, exported, stored } })

  expect(currentAfterCancel.style, '取消后当前图稿保持原样式').toEqual(before.style)
  expect(plusBlank.style, '加号新稿').toMatchObject(userDefault)
  expect(afterCloseAll.style, '关闭全部后的空白稿').toMatchObject(userDefault)
  expect(restartBlank.style, '重启后的首稿').toMatchObject(userDefault)
  expect(measured(canvas), '重启后首稿的画布实测').toEqual(expected)
  expect(measured(exported), '重启后首稿的导出 SVG 实测').toEqual(expected)
  expect(stored).toMatchObject(userDefault)
})

test('旧稿按已存样式或兼容回退显示，只读打开不添加修改标记也不改写原件', async () => {
  const { app, page } = await launchApp()
  const samples = {
    custom: await writeOldDocument('custom.mold', CUSTOM_STYLE),
    partial: await writeOldDocument('partial.mold', PARTIAL_STYLE),
    none: await writeOldDocument('none.mold'),
    legacy: test.info().outputPath('samples', 'legacy-ket.mold'),
  }
  await copyFile(path.resolve('tests/fixtures/legacy-ket.mold'), samples.legacy)
  const order = ['custom', 'partial', 'none', 'legacy'] as const
  const hashAll = async () => Object.fromEntries(await Promise.all(order.map(async (name) => [name, await sha256(samples[name])] as const)))
  const hashesBefore = await hashAll()
  const opened: Record<string, DocumentState> = {}
  const newAfterOld: Record<string, EngineOptions> = {}

  for (const name of order) {
    if (name !== 'custom') {
      await newDocumentTab(page)
      newAfterOld[name] = await engineOptions(page)
    }
    await openFile(page, app, samples[name])
    await page.waitForTimeout(1500)
    opened[name] = await documentState(page)
    await screenshotEvidence(page, `old-${name}-canvas.png`)
  }
  const openToasts = await toasts(page)

  const tabs = page.getByRole('tab')
  const revisited: Array<{ name: string } & DocumentState> = []
  for (const index of [0, 1, 2, 3, 0]) {
    await activateTab(page, tabs.nth(index))
    await page.waitForTimeout(800)
    revisited.push({ name: order[index], ...await documentState(page) })
  }
  const hashesAfter = await hashAll()
  await writeEvidence('old-documents.json', { hashesBefore, hashesAfter, opened, newAfterOld, openToasts, revisited })

  for (const name of order) expectClean(opened[name], path.basename(samples[name]), `刚打开的 ${name}`)
  expect(opened.custom.options.style).toMatchObject({ ...LEGACY_FALLBACK, ...CUSTOM_STYLE })
  expect(opened.custom.metrics).toMatchObject({ bondLength: 30, lineWidth: 3, fontSize: 18, subFontSize: 12 })
  expect(opened.custom.metrics.ratios.doubleSpacing).toBeCloseTo(0.22, 3)
  expect(opened.partial.options.style).toMatchObject({ ...LEGACY_FALLBACK, ...PARTIAL_STYLE })
  expect(opened.partial.metrics).toMatchObject({ bondLength: 40, lineWidth: 3, fontSize: 13, subFontSize: 13, doubleSpacing: 6 })
  expect(opened.none.options.style).toMatchObject(LEGACY_FALLBACK)
  expect(opened.none.metrics).toMatchObject({ bondLength: 40, lineWidth: 2, fontSize: 13, subFontSize: 13, doubleSpacing: 6 })
  expect(opened.legacy.options.style).toMatchObject(LEGACY_FALLBACK)
  expect(opened.legacy.options.derived.microModeScale).toBe(40)
  for (const name of ['partial', 'none'] as const) expect(opened[name].fingerprint, `${name} 的结构`).toBe(opened.custom.fingerprint)
  for (const name of ['partial', 'none', 'legacy'] as const) expect(newAfterOld[name].style, `打开旧稿后新建，再打开 ${name} 之前`).toMatchObject(ACS_1996)
  expect(openToasts, '打开旧稿时的提示').toEqual([])
  for (const visit of revisited) {
    expect(visit.options.style, `切回 ${visit.name} 的引擎选项`).toEqual(opened[visit.name].options.style)
    expect(visit.metrics, `切回 ${visit.name} 的画布实测`).toEqual(opened[visit.name].metrics)
    expect(visit.coordinates, `切回 ${visit.name} 的结构坐标`).toBe(opened[visit.name].coordinates)
    expect(visit.tabs.map((tab) => tab.dirty), `切回 ${visit.name} 后各图稿的修改标记`).toEqual([false, false, false, false])
  }
  expect(hashesAfter).toEqual(hashesBefore)
})

test('样式不同的两张图稿来回切换，各自保持样式和位置，不出现修改标记', async () => {
  const { app, page } = await launchApp()
  const custom = await writeOldDocument('custom.mold', CUSTOM_STYLE)

  await loadVerificationStructure(page)
  const acsFile = test.info().outputPath('acs.mold')
  await saveMold(page, app, acsFile)
  await continueFromSavedCopy(page, acsFile)
  const acsTab = page.getByRole('tab').first()
  const acs = await documentState(page)
  await openFile(page, app, custom)
  await page.waitForTimeout(1000)
  const customTab = page.getByRole('tab').nth(1)
  const old = await documentState(page)

  const visible = () => canvasSvg(page).evaluate((svg) => {
    const area = svg.getBoundingClientRect()
    const boxes = [...svg.querySelectorAll('path[data-bondid]')].map((node) => node.getBoundingClientRect())
    return boxes.length > 0 && boxes.every((box) => box.left >= area.left && box.right <= area.right && box.top >= area.top && box.bottom <= area.bottom)
  })
  const rounds: Array<{ name: string; visible: boolean } & DocumentState> = []
  for (let round = 0; round < 3; round += 1) {
    for (const [tab, name] of [[acsTab, 'acs.mold'], [customTab, 'custom.mold']] as const) {
      await activateTab(page, tab)
      await page.waitForTimeout(800)
      rounds.push({ name, visible: await visible(), ...await documentState(page) })
      if (round === 0) await screenshotEvidence(page, `switch-${name.replace('.mold', '')}.png`)
    }
  }
  await writeEvidence('switching.json', { acs, custom: old, rounds, hashAfter: await sha256(custom) })

  expect(acs.options.style).toMatchObject(ACS_1996)
  expect(acs.metrics.bondLength).toBe(19.2)
  expectClean(old, 'custom.mold', '刚打开的旧稿')
  expect(old.options.style).toMatchObject({ ...LEGACY_FALLBACK, ...CUSTOM_STYLE })
  expect(old.metrics.bondLength).toBe(30)
  for (const [index, visit] of rounds.entries()) {
    const expected = visit.name === 'acs.mold' ? acs : old
    const label = `第 ${Math.floor(index / 2) + 1} 轮切到 ${visit.name}`
    expect(visit.options.style, `${label} 的引擎选项`).toEqual(expected.options.style)
    expect(visit.options.derived, `${label} 的换算值`).toEqual(expected.options.derived)
    expect(visit.metrics, `${label} 的画布实测`).toEqual(expected.metrics)
    expect(visit.coordinates, `${label} 的结构坐标`).toBe(expected.coordinates)
    expect(visit.visible, `${label} 时结构留在视口内`).toBe(true)
    expectClean(visit, visit.name, label)
    expect(visit.tabs.map((item) => item.dirty), `${label} 后两张图稿的修改标记`).toEqual([false, false])
  }
})

test('新稿保存后重开，结构、文档样式和实测保持不变', async () => {
  const { app, page } = await launchApp()
  await loadVerificationStructure(page)
  const before = { ...await documentState(page), ket: await page.evaluate(() => window.ketcher!.getKet()) }
  const file = test.info().outputPath('new-acs.mold')
  await saveMold(page, app, file)
  await continueFromSavedCopy(page, file)
  const stored = { style: await storedStyle(file), ket: await storedKet(file), sha: await sha256(file) }
  const saved = await documentState(page)

  await newDocumentTab(page)
  await page.getByRole('tab').first().locator('.document-tab-close').click()
  await expect(page.getByRole('tab')).toHaveCount(1)
  await openFile(page, app, file)
  await page.waitForTimeout(1500)
  const after = { ...await documentState(page), ket: await page.evaluate(() => window.ketcher!.getKet()) }
  const reopenToasts = await reopenNotices(page)
  const shaAfter = await sha256(file)
  await screenshotEvidence(page, 'reopened-canvas.png')
  await writeEvidence('save-reopen.json', { before, stored, saved, after, reopenToasts, shaAfter })

  const molecule = (ket: string) => {
    const { atoms, bonds } = (JSON.parse(ket) as { mol0: { atoms: Array<{ label: string; location: number[] }>; bonds: Array<{ type: number; atoms: number[]; stereo?: number }> } }).mol0
    const [x0, y0] = atoms[0].location
    return { atoms: atoms.map(({ label, location }) => [label, (location[0] - x0).toFixed(3), (location[1] - y0).toFixed(3)]), bonds }
  }
  expect(stored.style).toMatchObject(ACS_1996)
  expect(molecule(stored.ket)).toEqual(molecule(VERIFICATION_KET))
  expect(molecule(before.ket)).toEqual(molecule(stored.ket))
  expect(molecule(after.ket)).toEqual(molecule(stored.ket))
  expect(after.fingerprint).toBe(before.fingerprint)
  expect(after.options.style).toEqual(before.options.style)
  expect(after.options.derived).toEqual(before.options.derived)
  expect(after.metrics).toEqual(before.metrics)
  expect(reopenToasts, '重开时的提示').toEqual([])
  expectClean(saved, 'new-acs.mold', '保存后')
  expectClean(after, 'new-acs.mold', '重开后')
  expect(shaAfter).toBe(stored.sha)
})

/**
 * 浏览器按显示倍率对字体度量取整：同一个 13⅓ px 的字，在 150% 的画布、自动适配的预览和 100% 的文件里量出的包围盒不同。
 * 三处调到同一倍率（100%）后应当重合；各自默认倍率下的差不超过 100% 时的一个像素。
 */
const SAME_SCALE_TOLERANCE = 0.01
const DISPLAY_SCALE_TOLERANCE = 1

test('ACS 图稿的标签在引擎首次测量时已是 Arial 10 pt，预览、画布和导出 SVG 的键端与上下标一致，导出不裁字', async () => {
  const { app, page } = await launchApp()
  await recordFirstLabelMeasurements(page)
  await loadLabelSample(page)
  const options = await engineOptions(page)
  const canvasRaw = await measureCanvas(page)
  const boxes = await canvasLabelBoxes(page)
  await screenshotEvidence(page, 'labels-canvas.png')

  const dialog = await openStyleSettings(page)
  const previewRaw = await measurePreview(page)
  await screenshotEvidence(dialog.getByTestId('style-preview-canvas'), 'labels-preview.png')
  const previewFullRaw = await measurePreviewAtFullSize(page)
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(dialog).toHaveCount(0)

  const svgFile = evidencePath('labels-export.svg')
  await exportSvg(page, app, svgFile)
  const exportRaw = await measureSvgFile(svgFile, evidencePath('labels-export.png'))
  const ink = await svgInkMargins(svgFile, evidencePath('labels-export-8x.png'))
  const measurements = await firstLabelMeasurements(page)

  await page.evaluate(() => { window.ketcher!.editor.zoom(1); window.ketcher!.editor.render.update(true) })
  // 电荷记号在缩放之后由软件重新摆放，等画布连续两次读数相同再量。
  let lastCanvas = ''
  await expect.poll(async () => {
    const now = JSON.stringify(await measureCanvas(page))
    const same = now === lastCanvas
    lastCanvas = now
    return same
  }, { timeout: 10_000 }).toBe(true)
  const canvasFullRaw = await measureCanvas(page)
  const fullBoxes = await canvasLabelBoxes(page)
  await page.evaluate(() => { window.ketcher!.editor.zoom(1.5); window.ketcher!.editor.render.update(true) })

  const file = test.info().outputPath('labels.mold')
  await saveMold(page, app, file)
  await continueFromSavedCopy(page, file)
  await newDocumentTab(page)
  await page.getByRole('tab').first().locator('.document-tab-close').click()
  await expect(page.getByRole('tab')).toHaveCount(1)
  await recordFirstLabelMeasurements(page)
  await openFile(page, app, file)
  await page.waitForTimeout(1200)
  const reopenedRaw = await measureCanvas(page)
  const reopenedBoxes = await canvasLabelBoxes(page)
  const reopenedMeasurements = await firstLabelMeasurements(page)
  const reopenedState = await documentState(page)

  const geometry = {
    canvas: labelGeometry(canvasRaw), preview: labelGeometry(previewRaw), exported: labelGeometry(exportRaw), reopened: labelGeometry(reopenedRaw),
    canvasFull: labelGeometry(canvasFullRaw), previewFull: labelGeometry(previewFullRaw),
  }
  // 电荷记号是软件自己画的一个小文字框（）。150% 的画布上文字框按 2/3 像素取整，它和 100% 的导出文件最多会差到 1.34。
  // 不同倍率之间的比较把它单独列出，同倍率的比较仍然包含它。
  const only = (item: typeof geometry.canvas, charge: boolean) => ({ ...item, labels: item.labels.filter((label) => (label.text === '+') === charge) })
  const chargeAcrossScales = {
    preview: geometryDeviation(only(geometry.canvas, true), only(geometry.preview, true)).labels,
    exported: geometryDeviation(only(geometry.canvas, true), only(geometry.exported, true)).labels,
  }
  const deviation = {
    preview: { ...geometryDeviation(geometry.canvas, geometry.preview), labels: geometryDeviation(only(geometry.canvas, false), only(geometry.preview, false)).labels },
    exported: { ...geometryDeviation(geometry.canvas, geometry.exported), labels: geometryDeviation(only(geometry.canvas, false), only(geometry.exported, false)).labels },
    reopened: geometryDeviation(geometry.canvas, geometry.reopened),
    canvasFull: geometryDeviation(geometry.exported, geometry.canvasFull),
    previewFull: geometryDeviation(geometry.exported, geometry.previewFull),
  }
  const screenScale = {
    canvas: canvasRaw.screenScale.x, preview: previewRaw.screenScale.x, exported: exportRaw.screenScale.x,
    canvasFull: canvasFullRaw.screenScale.x, previewFull: previewFullRaw.screenScale.x, reopened: reopenedRaw.screenScale.x,
  }
  const margins = contentMargins(exportRaw)
  const sizes = (surface: string, list = measurements) => [...new Set(list.filter((item) => item.surface === surface).map((item) => item.fontSize))]
  const firstMeasured = { canvas: sizes('canvas'), preview: sizes('preview'), exported: sizes('export'), reopened: sizes('canvas', reopenedMeasurements) }
  await writeEvidence('labels.json', {
    style: options.style, derived: options.derived, firstMeasured, measurements, reopenedMeasurements, boxes, fullBoxes, reopenedBoxes, geometry, deviation,
    exported: { viewBox: exportRaw.viewBox, width: exportRaw.widthAttr, height: exportRaw.heightAttr, client: exportRaw.client, margins, ink },
    screenScale,
  })
  await page.evaluate(() => { window.ketcher!.editor.zoom(4); window.ketcher!.editor.centerStruct() })
  await screenshotEvidence(page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas'), 'labels-canvas-400.png')

  expect(options.style).toMatchObject(ACS_1996)
  expect(firstMeasured, '引擎第一次量标签时的字号').toEqual({ canvas: ['13.3333px'], preview: ['13.3333px'], exported: ['13.3333px'], reopened: ['13.3333px'] })
  for (const [name, list] of [['画布', boxes], ['100% 的画布', fullBoxes], ['重开后的画布', reopenedBoxes]] as const) {
    expect(list.length, `${name}的标签文字`).toBeGreaterThanOrEqual(10)
    for (const box of list) {
      expect(box.fontSize, `${name}上「${box.text}」的字号`).toBe('13.3333px')
      expect(box.deviation, `${name}上「${box.text}」与引擎量到的包围盒的差`).not.toBeNull()
      // 电荷记号从 起由软件自己摆放和避让，不在引擎量到的位置上，位置由 charge-layout 的用例核对。
      if (box.text === '+') continue
      expect(box.deviation!, `${name}上「${box.text}」与引擎量到的包围盒的差`).toBeLessThan(0.01)
    }
  }
  for (const [name, item] of Object.entries(geometry)) {
    expect(item.fontSizes, `${name} 的字号`).toEqual([13.3333])
    expect(item.fontSizes[0] * 0.75, `${name} 的字号（pt）`).toBeCloseTo(ACS_1996.fontsz, 3)
    expect(item.fontFamilies.every((family) => /Arial/.test(family)), `${name} 的字体`).toBe(true)
    expect(item.labels.map((label) => label.text).sort(), `${name} 的标签文字`).toEqual(['+', '3', '3', 'C', 'C', 'H', 'H', 'H', 'H', 'N', 'N', 'O'])
    expect(item.minClearance, `${name} 里键的外缘到文字的最小距离`).toBeGreaterThan(0)
    expect(item.scripts.map((script) => script.text).sort(), `${name} 的上下标`).toEqual(['+', '3', '3'])
    for (const script of item.scripts) {
      // 下标仍由引擎排版。电荷记号由软件自己摆放（），这里只要求它在基线以上，具体位置由 charge-layout 的用例核对。
      if (script.text === '+') expect(script.shift, `${name} 里「+」相对「${script.base}」的竖向位移`).toBeLessThan(0)
      else expect(script.shift, `${name} 里「${script.text}」相对「${script.base}」的竖向位移`).toBeCloseTo(0.2, 2)
    }
  }
  expect(screenScale.canvasFull, '画布调到 100% 后的显示倍率').toBeCloseTo(1, 3)
  expect(screenScale.previewFull, '预览按原尺寸显示后的倍率').toBeCloseTo(1, 3)
  expect(screenScale.exported, '导出文件的显示倍率').toBeCloseTo(1, 3)
  expect(deviation.canvasFull.labels, '同为 100% 时画布与导出 SVG 的标签包围盒').toBeLessThanOrEqual(SAME_SCALE_TOLERANCE)
  expect(deviation.canvasFull.bonds, '同为 100% 时画布与导出 SVG 的键端').toBeLessThanOrEqual(SAME_SCALE_TOLERANCE)
  expect(deviation.previewFull.labels, '同为 100% 时预览与导出 SVG 的标签包围盒').toBeLessThanOrEqual(SAME_SCALE_TOLERANCE)
  expect(deviation.previewFull.bonds, '同为 100% 时预览与导出 SVG 的键端').toBeLessThanOrEqual(SAME_SCALE_TOLERANCE)
  expect(deviation.preview.labels, '默认倍率下预览与画布的标签包围盒').toBeLessThanOrEqual(DISPLAY_SCALE_TOLERANCE)
  expect(deviation.preview.bonds, '默认倍率下预览与画布的键端').toBeLessThanOrEqual(DISPLAY_SCALE_TOLERANCE)
  expect(deviation.exported.labels, '默认倍率下导出 SVG 与画布的标签包围盒').toBeLessThanOrEqual(DISPLAY_SCALE_TOLERANCE)
  expect(deviation.exported.bonds, '默认倍率下导出 SVG 与画布的键端').toBeLessThanOrEqual(DISPLAY_SCALE_TOLERANCE)
  expect(chargeAcrossScales.preview, '默认倍率下预览与画布的电荷记号').toBeLessThanOrEqual(1.5)
  expect(chargeAcrossScales.exported, '默认倍率下导出 SVG 与画布的电荷记号').toBeLessThanOrEqual(1.5)
  expect(deviation.reopened.labels, '保存重开前后的标签包围盒').toBeLessThanOrEqual(SAME_SCALE_TOLERANCE)
  expect(deviation.reopened.bonds, '保存重开前后的键端').toBeLessThanOrEqual(SAME_SCALE_TOLERANCE)
  expect(Number.parseFloat(exportRaw.widthAttr!), '导出宽度等于视图框宽度').toBeCloseTo(exportRaw.viewBox!.width, 3)
  for (const [side, value] of Object.entries(margins!)) expect(value, `导出内容到视图框${side}边的距离`).toBeGreaterThanOrEqual(1)
  for (const side of ['left', 'top', 'right', 'bottom'] as const) expect(ink[side], `导出文件着墨区到${side}边的距离`).toBeGreaterThan(0.5)
  expectClean(reopenedState, 'labels.mold', '重开后')
})

test('旧稿只读打开时保留取整后的外观：1.5 px 线宽画成 2 px，没有预设标记的 ACS 参数不按标称值输出', async () => {
  const { app, page } = await launchApp()
  const samples = {
    fraction: await writeOldDocument('fraction.mold', { ...CUSTOM_STYLE, bondThickness: 1.5 }),
    whole: await writeOldDocument('whole.mold', CUSTOM_STYLE),
    oldAcs: await writeOldDocument('old-acs.mold', UNMARKED_ACS_STYLE),
  }
  const order = ['fraction', 'whole', 'oldAcs'] as const
  const hashAll = async () => Object.fromEntries(await Promise.all(order.map(async (name) => [name, await sha256(samples[name])] as const)))
  const hashes = await hashAll()
  const opened: Record<string, DocumentState> = {}
  const firstMeasured: Record<string, string[]> = {}
  for (const name of order) {
    if (name !== 'fraction') await newDocumentTab(page)
    await recordFirstLabelMeasurements(page)
    await openFile(page, app, samples[name])
    await page.waitForTimeout(1200)
    opened[name] = await documentState(page)
    firstMeasured[name] = [...new Set((await firstLabelMeasurements(page, true)).map((item) => item.fontSize))].sort()
    await screenshotEvidence(page, `old-${name}-canvas.png`)
  }
  const revisited: Array<{ name: string } & DocumentState> = []
  const tabs = page.getByRole('tab')
  for (const index of [0, 1, 2, 0]) {
    await activateTab(page, tabs.nth(index))
    await page.waitForTimeout(600)
    revisited.push({ name: order[index], ...await documentState(page) })
  }
  const hashesAfter = await hashAll()
  await writeEvidence('old-rounding.json', { hashes, hashesAfter, opened, firstMeasured, revisited, openToasts: await toasts(page) })

  expect(opened.fraction.metrics, '存 1.5 px 线宽的旧稿').toMatchObject({ bondLength: 30, lineWidth: 2, fontSize: 18, subFontSize: 12 })
  expect(opened.whole.metrics, '存 3 px 线宽的旧稿').toMatchObject({ bondLength: 30, lineWidth: 3, fontSize: 18, subFontSize: 12 })
  expect(opened.oldAcs.metrics, '没有预设标记、参数与 ACS 相同的旧稿').toMatchObject({ bondLength: 19, lineWidth: 1, fontSize: 13, subFontSize: 13 })
  expect(firstMeasured, '画布上现有文字被引擎第一次量到时的字号').toEqual({ fraction: ['12px', '18px'], whole: ['12px', '18px'], oldAcs: ['13px'] })
  expectClean(opened.fraction, 'fraction.mold', '刚打开的 fraction')
  expectClean(opened.whole, 'whole.mold', '刚打开的 whole')
  expectClean(opened.oldAcs, 'old-acs.mold', '刚打开的 old-acs')
  for (const visit of revisited) {
    expect(visit.metrics, `切回 ${visit.name} 的画布实测`).toEqual(opened[visit.name].metrics)
    expect(visit.coordinates, `切回 ${visit.name} 的结构坐标`).toBe(opened[visit.name].coordinates)
    expect(visit.tabs.map((tab) => tab.dirty), `切回 ${visit.name} 后各图稿的修改标记`).toEqual([false, false, false])
  }
  expect(await toasts(page), '打开旧稿时的提示').toEqual([])
  expect(hashesAfter).toEqual(hashes)
})

test('旧稿显式应用 ACS 1996 后按标称值输出，另存重开后仍按 ACS 图稿显示，原件不变', async () => {
  const { app, page } = await launchApp()
  const original = await writeOldDocument('old-acs.mold', UNMARKED_ACS_STYLE)
  const hash = await sha256(original)
  await openFile(page, app, original)
  await page.waitForTimeout(1200)
  const opened = await documentState(page)

  const dialog = await openStyleSettings(page)
  await loadAcsPreset(dialog)
  await dialog.getByTestId('apply-settings').click()
  await expect(dialog).toHaveCount(0)
  await expect.poll(async () => metricsOf(await measureCanvas(page)).bondLength, { timeout: 8_000 }).toBe(19.2).catch(() => undefined)
  const applied = await documentState(page)
  await screenshotEvidence(page, 'reapplied-canvas.png')

  const copy = test.info().outputPath('old-acs-reapplied.mold')
  await saveMold(page, app, copy, /^另存为/)
  await continueFromSavedCopy(page, copy)
  const saved = await documentState(page)
  const stored = await storedStyle(copy)
  const hashAfterSaveAs = await sha256(original)

  await newDocumentTab(page)
  await page.getByRole('tab').first().locator('.document-tab-close').click()
  await expect(page.getByRole('tab')).toHaveCount(1)
  await openFile(page, app, copy)
  await page.waitForTimeout(1200)
  const reopened = await documentState(page)
  const reopenToasts = await reopenNotices(page)
  await screenshotEvidence(page, 'reopened-canvas.png')
  const svgFile = evidencePath('reopened-export.svg')
  await exportSvg(page, app, svgFile)
  const exported = metricsOf(await measureSvgFile(svgFile, evidencePath('reopened-export.png')))
  await writeEvidence('old-acs-reapply.json', { hash, hashAfterSaveAs, copySha: await sha256(copy), opened, applied, saved, stored, reopened, reopenToasts, exported })

  expectClean(opened, 'old-acs.mold', '刚打开的旧稿')
  expect(opened.metrics, '应用 ACS 之前').toMatchObject({ bondLength: 19, lineWidth: 1, fontSize: 13 })
  expect(applied.title, '应用 ACS 之后的标题').toBe('*old-acs.mold - 分子设计（MolDesign）')
  expect(applied.metrics, '应用 ACS 之后').toMatchObject({ bondLength: 19.2, lineWidth: 0.8, fontSize: 13.3333, subFontSize: 13.3333 })
  expect(applied.coordinates, '应用 ACS 不移动结构').toBe(opened.coordinates)
  expectClean(saved, 'old-acs-reapplied.mold', '另存后')
  expect(stored).toMatchObject({ ...ACS_1996, preset: 'acs-1996' })
  expect(hashAfterSaveAs, '另存不改写原件').toBe(hash)
  expectClean(reopened, 'old-acs-reapplied.mold', '重开后')
  expect(reopened.metrics, '重开后的画布实测').toEqual(applied.metrics)
  expect(reopened.fingerprint, '重开后的结构').toBe(opened.fingerprint)
  expect(exported, '重开后导出的 SVG').toMatchObject({ bondLength: 19.2, lineWidth: 0.8, fontSize: 13.3333, subFontSize: 13.3333 })
  expect(reopenToasts, '重开时的提示').toEqual([])
})

/** 一处输出里的字号：结构标签（原子符号、氢、下标）和各个文字对象分开列。 */
const fontSizesOf = (raw: RawSvg) => ({
  labels: [...new Set(raw.texts.filter((item) => item.textId === null).map((item) => item.fontSize))],
  texts: Object.fromEntries(raw.texts.filter((item) => item.textId !== null).map((item) => [item.text, { size: item.fontSize, attribute: item.fontSizeAttr }])),
})

async function addTextObject(page: Page, position: { x: number; y: number }, content: string, size?: string): Promise<void> {
  const count = await page.evaluate(() => window.ketcher!.editor.struct().texts.size)
  await page.locator('.bottom-view-bar').getByTestId('mold-text').click()
  await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').click({ position })
  const editor = page.getByTestId('inline-text-editor')
  await editor.fill(content)
  await editor.press('Enter')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().texts.size)).toBe(count + 1)
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  if (!size) return
  await page.locator('[data-ketcher-editor]:visible [data-text-id]').filter({ hasText: content }).first().click()
  const field = page.getByTestId('text-format-toolbar').getByRole('spinbutton', { name: '字号', exact: true })
  await field.fill(size)
  await expect(editor.locator(`[style*="font-size: ${size}px"]`)).toHaveText(content)
  await editor.press('Enter')
  await expect.poll(() => page.evaluate(() => [...window.ketcher!.editor.struct().texts.values()].map((item) => item.content).join(' '))).toContain(`${size}px`)
}

test('ACS 图稿里杂原子标签是 Arial 10 pt，单独设成 13 px 的文字对象保持 13 px，导出和另存重开后不变', async () => {
  const { app, page } = await launchApp()
  await recordFirstLabelMeasurements(page)
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(3)
  await addTextObject(page, { x: 320, y: 160 }, 'review13', '13')
  await addTextObject(page, { x: 320, y: 620 }, 'plain')
  await page.evaluate(() => window.ketcher!.editor.selection(null))
  await page.mouse.move(40, 400)

  const options = await engineOptions(page)
  const canvas = fontSizesOf(await measureCanvas(page))
  await screenshotEvidence(page, 'text-canvas.png')
  const svgFile = evidencePath('text-export.svg')
  await exportSvg(page, app, svgFile)
  const exported = fontSizesOf(await measureSvgFile(svgFile, evidencePath('text-export.png')))
  const measured = (await firstLabelMeasurements(page)).filter((item) => item.text === 'review13')

  const file = test.info().outputPath('text.mold')
  await saveMold(page, app, file, /^另存为/)
  await continueFromSavedCopy(page, file)
  const ket = JSON.stringify(JSON.parse(await storedKet(file)))
  const stored = await storedStyle(file)
  await newDocumentTab(page)
  await page.getByRole('tab').first().locator('.document-tab-close').click()
  await expect(page.getByRole('tab')).toHaveCount(1)
  await openFile(page, app, file)
  await page.waitForTimeout(1200)
  const reopenedState = await documentState(page)
  const reopened = fontSizesOf(await measureCanvas(page))
  const reopenedSvg = evidencePath('text-reopened-export.svg')
  await exportSvg(page, app, reopenedSvg)
  const reopenedExport = fontSizesOf(await measureSvgFile(reopenedSvg, evidencePath('text-reopened-export.png')))
  await writeEvidence('text-objects.json', { style: options.style, canvas, exported, reopened, reopenedExport, measured, stored, ketHasExplicitSize: ket.includes('"text":"review13","font":{"size":13') })

  const expected = { labels: [13.3333], texts: { review13: { size: 13, attribute: '13px' }, plain: { size: 13, attribute: '13px' } } }
  expect(options.style).toMatchObject(ACS_1996)
  expect(ket, '文件里单独设了字号的文字对象').toContain('"text":"review13","font":{"size":13')
  expect(stored).toMatchObject({ preset: 'acs-1996' })
  expect(canvas, '画布').toEqual(expected)
  expect(exported, '独立打开的导出 SVG').toEqual(expected)
  expect(reopened, '另存重开后的画布').toEqual(expected)
  expect(reopenedExport, '另存重开后导出的 SVG').toEqual(expected)
  expect(measured.length, '引擎量过单独设字号的文字').toBeGreaterThanOrEqual(2)
  expect([...new Set(measured.map((item) => item.fontSize))], '引擎第一次量单独设字号的文字时的字号').toEqual(['13px'])
  expectClean(reopenedState, 'text.mold', '重开后')
})

test('ACS 图稿只改键长、线宽或字号中的一项时，其余两项仍按标称值输出，保存重开后保持', async () => {
  const { app, page } = await launchApp()
  const cases = [
    { name: 'bond', label: '只改键长为 30.5 pt', expected: { bondLength: 41, lineWidth: 0.8, fontSize: 13.3333, subFontSize: 13.3333 }, stored: { bondLength: 30.5, bondLengthUnit: 'pt' },
      change: async (dialog: Locator) => { await setNumber(dialog, '键长', '30.5') } },
    { name: 'width', label: '只改线宽为 1.5 px', expected: { bondLength: 19.2, lineWidth: 2, fontSize: 13.3333, subFontSize: 13.3333 }, stored: { bondThickness: 1.5, bondThicknessUnit: 'px' },
      change: async (dialog: Locator) => { await dialog.getByRole('combobox', { name: '线宽单位' }).selectOption('px'); await setNumber(dialog, '键线宽', '1.5') } },
    { name: 'font', label: '只改字号为 12 pt', expected: { bondLength: 19.2, lineWidth: 0.8, fontSize: 16, subFontSize: 13.3333 }, stored: { fontsz: 12, fontszUnit: 'pt' },
      change: async (dialog: Locator) => { await setNumber(dialog, '字号', '12') } },
  ]
  const pick = (metrics: StyleMetrics) => ({ bondLength: metrics.bondLength, lineWidth: metrics.lineWidth, fontSize: metrics.fontSize, subFontSize: metrics.subFontSize })
  const results: Record<string, Record<string, unknown>> = {}
  const files: Record<string, string> = {}

  for (const item of cases) {
    if (item !== cases[0]) await newDocumentTab(page)
    await loadVerificationStructure(page)
    const before = pick(metricsOf(await measureCanvas(page)))
    const coordinates = await absoluteCoordinates(page)
    const dialog = await openStyleSettings(page)
    await item.change(dialog)
    const preview = pick(metricsOf(await measurePreview(page)))
    await dialog.getByTestId('apply-settings').click()
    await expect(dialog).toHaveCount(0)
    await expect.poll(async () => pick(metricsOf(await measureCanvas(page))), { timeout: 8_000 }).toEqual(item.expected).catch(() => undefined)
    const canvas = pick(metricsOf(await measureCanvas(page)))
    await screenshotEvidence(page, `single-${item.name}-canvas.png`)
    const svgFile = evidencePath(`single-${item.name}-export.svg`)
    await exportSvg(page, app, svgFile)
    const exported = pick(metricsOf(await measureSvgFile(svgFile, evidencePath(`single-${item.name}-export.png`))))
    files[item.name] = test.info().outputPath(`single-${item.name}.mold`)
    await saveMold(page, app, files[item.name])
    // 先比较坐标，再让 Web 从下载的副本继续。重开会重新摆放视口。
    const moved = await absoluteCoordinates(page) !== coordinates
    await continueFromSavedCopy(page, files[item.name])
    results[item.name] = { before, preview, canvas, exported, moved, stored: await storedStyle(files[item.name]) }
  }

  await closeAllTabs(page)
  for (const item of cases) {
    if (item !== cases[0]) await newDocumentTab(page)
    await openFile(page, app, files[item.name])
    await page.waitForTimeout(1000)
    results[item.name].reopened = pick(metricsOf(await measureCanvas(page)))
    results[item.name].reopenedTitle = await page.title()
  }
  const restore = await openStyleSettings(page)
  await setNumber(restore, '字号', '10')
  await restore.getByTestId('apply-settings').click()
  await expect(restore).toHaveCount(0)
  await expect.poll(async () => metricsOf(await measureCanvas(page)).fontSize, { timeout: 8_000 }).toBe(13.3333).catch(() => undefined)
  const restored = pick(metricsOf(await measureCanvas(page)))

  await writeEvidence('single-item.json', { results, restored })

  const nominal = { bondLength: 19.2, lineWidth: 0.8, fontSize: 13.3333, subFontSize: 13.3333 }
  for (const item of cases) {
    const result = results[item.name]
    expect(result.before, `${item.label}：修改前`).toEqual(nominal)
    expect(result.preview, `${item.label}：设置页预览`).toEqual(item.expected)
    expect(result.canvas, `${item.label}：画布`).toEqual(item.expected)
    expect(result.exported, `${item.label}：导出 SVG`).toEqual(item.expected)
    expect(result.moved, `${item.label}：结构坐标变动`).toBe(false)
    expect(result.stored, `${item.label}：文件里的样式`).toMatchObject({ ...ACS_1996, ...item.stored, preset: 'acs-1996' })
    expect(result.reopened, `${item.label}：保存重开后`).toEqual(item.expected)
    expect(result.reopenedTitle, `${item.label}：重开后的标题`).toBe(`single-${item.name}.mold - 分子设计（MolDesign）`)
  }
  expect(restored, '字号改回 10 pt 后').toEqual(nominal)
})

test('一张图稿改样式时，另一张图稿的坐标、星号、撤销历史和视口不变，引擎对象上的方法没有被替换', async () => {
  const { app, page } = await launchApp()
  const state = () => page.evaluate(() => {
    const editor = window.ketcher!.editor as unknown as {
      historyPtr: number; historyStack: unknown[]; zoom(): number
      render: { viewBox: { minX: number; minY: number; width: number; height: number }; options: { microModeScale: number } }
      struct(): { atoms: Map<number, { label: string; pp: { x: number; y: number } }> }
    }
    const round = (value: number) => Math.round(value * 1000) / 1000
    // 实例上自带的函数若既不是引擎原型上的同名方法，也不是引擎自己 bind 出来的，就是被外部替换过。
    const replaced = (target: object) => ['options', 'struct', 'setOptions', 'update', 'updateOptions', 'setMolecule'].filter((name) => {
      const own = Object.getOwnPropertyDescriptor(target, name)?.value as unknown
      if (typeof own !== 'function') return false
      const source = Function.prototype.toString.call(own)
      const inherited = (Object.getPrototypeOf(target) as Record<string, unknown>)[name]
      return !source.includes('[native code]') && (typeof inherited !== 'function' || Function.prototype.toString.call(inherited) !== source)
    })
    const box = editor.render.viewBox
    const scale = editor.render.options.microModeScale
    return {
      coordinates: JSON.stringify([...editor.struct().atoms.values()].map((atom) => [atom.label, round(atom.pp.x), round(atom.pp.y)])),
      history: { pointer: editor.historyPtr, length: editor.historyStack.length },
      viewBox: { minX: round(box.minX), minY: round(box.minY), width: round(box.width), height: round(box.height) },
      modelCenter: { x: round((box.minX + box.width / 2) / scale), y: round((box.minY + box.height / 2) / scale) },
      zoom: editor.zoom(),
      scale,
      ownMethods: [...replaced(editor), ...replaced(editor.render)],
    }
  })
  const background = () => page.locator('.editor-tab-content:not(.active) [data-testid="ketcher-canvas"] path[data-bondid]')
    .evaluateAll((paths) => paths.map((path) => path.getAttribute('d')).join('|'))

  await loadVerificationStructure(page)
  await saveMold(page, app, test.info().outputPath('a.mold'))
  await continueFromSavedCopy(page, test.info().outputPath('a.mold'))
  const tabA = page.getByRole('tab').first()
  const tabB = await newDocumentTab(page)
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(3)
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  await page.getByTestId('mold-atom-C').click()
  for (const [index, position] of [{ x: 300, y: 200 }, { x: 420, y: 200 }].entries()) {
    await canvas.click({ position })
    await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(4 + index)
  }
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await saveMold(page, app, test.info().outputPath('b.mold'))
  // 后面要撤销 B 的一步。Web 上已保存的图稿只能靠重开得到，重开没有撤销历史，所以 B 在 Web 上保持带星号（F-090）。
  const bDirty = isBrowser()
  const beforeB = { ...await state(), tabs: await tabStates(page), metrics: metricsOf(await measureCanvas(page)) }

  await activateTab(page, tabA)
  await expect.poll(async () => (await state()).viewBox.width, { message: '标签重新显示后视口恢复尺寸' }).toBeGreaterThan(0)
  const beforeA = await state()
  const backgroundBefore = await background()
  const dialog = await openStyleSettings(page)
  await setNumber(dialog, '键长', '30.5')
  await dialog.getByTestId('apply-settings').click()
  await expect(dialog).toHaveCount(0)
  await expect.poll(async () => (await state()).scale, { timeout: 8_000 }).toBe(41).catch(() => undefined)
  const afterA = { ...await state(), tabs: await tabStates(page) }
  const backgroundAfter = await background()

  await activateTab(page, tabB)
  await page.waitForTimeout(600)
  const afterB = { ...await state(), tabs: await tabStates(page), metrics: metricsOf(await measureCanvas(page)) }
  await page.getByRole('button', { name: '撤销（Ctrl+Z）', exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(4)
  const undone = await state()
  await activateTab(page, tabA)
  await page.waitForTimeout(600)
  const returnedA = { ...await state(), tabs: await tabStates(page) }
  await writeEvidence('two-documents.json', { beforeA, afterA, returnedA, beforeB, afterB, undone, backgroundUnchanged: backgroundBefore === backgroundAfter, backgroundPaths: backgroundBefore.split('|').length })

  expect(backgroundBefore.split('|').length, '后台图稿 B 的键路径').toBe(2)
  expect(backgroundAfter, 'A 改样式后，后台图稿 B 的画布').toBe(backgroundBefore)
  expect(afterA.scale, 'A 的键长').toBe(41)
  expect(afterA.coordinates, 'A 的结构坐标').toBe(beforeA.coordinates)
  expect(afterA.history, 'A 的撤销历史').toEqual(beforeA.history)
  expect(afterA.modelCenter, 'A 的视口中心（模型坐标）').toEqual(beforeA.modelCenter)
  expect(afterA.zoom).toBe(beforeA.zoom)
  expect(afterA.tabs.map((tab) => tab.dirty), '改样式后 A 有星号，B 的星号不变').toEqual([true, bDirty])
  expect(afterA.ownMethods, 'A 的编辑器和渲染器上没有被替换的方法').toEqual([])
  expect({ ...afterB, tabs: afterB.tabs.map((tab) => tab.dirty) }, '切回 B').toEqual({ ...beforeB, tabs: [true, bDirty] })
  expect(afterB.scale, 'B 的键长').toBe(19.2)
  expect(afterB.ownMethods, 'B 的编辑器和渲染器上没有被替换的方法').toEqual([])
  expect(undone.history.pointer, 'B 撤销一步').toBe(beforeB.history.pointer - 1)
  expect(returnedA.scale, '切回 A 仍是改过的键长').toBe(41)
  expect(returnedA.coordinates).toBe(beforeA.coordinates)
  expect(returnedA.viewBox, '切回 A 的视口').toEqual(afterA.viewBox)
})

test('恢复草稿时每份草稿带回自己的样式', async () => {
  const { app, page } = await launchApp()
  const custom = await writeOldDocument('custom.mold', CUSTOM_STYLE)
  const draftCount = () => page.evaluate(() => new Promise<number>((resolve, reject) => {
    const open = indexedDB.open('moldesign-recovery', 2)
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const transaction = db.transaction('tab-drafts')
      const count = transaction.objectStore('tab-drafts').count()
      transaction.oncomplete = () => { db.close(); resolve(count.result) }
      transaction.onabort = () => { db.close(); reject(transaction.error) }
    }
  }))

  await loadVerificationStructure(page)
  await openFile(page, app, custom)
  await page.waitForTimeout(800)
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await expect.poll(async () => (await tabStates(page)).map((tab) => tab.dirty)).toEqual([true, true])
  await expect.poll(draftCount, { timeout: 30_000 }).toBe(2)

  await page.reload()
  const recovery = page.getByRole('dialog', { name: '恢复未保存的文档' })
  await expect(recovery).toBeVisible({ timeout: 45_000 })
  await expect(recovery.getByTestId('recovery-draft')).toHaveCount(2)
  await recovery.getByTestId('recovery-restore-all').click()
  await expect(recovery).toBeHidden()
  await expect(page.getByRole('tab')).toHaveCount(2)

  const restored: Array<{ tab: number; atoms: number; options: EngineOptions }> = []
  const tabs = page.getByRole('tab')
  // 恢复第二份草稿时先创建空标签，写回内容和保存点后才能切稿。
  await expect(tabs.filter({ hasText: '-恢复副本.mold' })).toHaveCount(2)
  await expect(page.getByTestId('document-state')).toHaveText('有未保存更改')
  for (const index of [0, 1, 0, 1]) {
    await activateTab(page, tabs.nth(index))
    await page.waitForTimeout(500)
    restored.push({ tab: index, atoms: await page.evaluate(() => window.ketcher!.editor.struct().atoms.size), options: await engineOptions(page) })
  }
  await writeEvidence('recovery.json', { restored, tabs: await tabStates(page) })

  expect(restored.map((item) => item.atoms).sort()).toEqual([3, 3, 9, 9])
  for (const item of restored) {
    if (item.atoms === 3) expect(item.options.style, '从自定义样式旧稿恢复的草稿').toMatchObject({ ...LEGACY_FALLBACK, ...CUSTOM_STYLE })
    else expect(item.options.style, '从 ACS 新稿恢复的草稿').toMatchObject(ACS_1996)
  }
})

test('关闭全部后的空白稿用键工具落笔，首笔键长与续画链角符合 ACS 1996', async () => {
  const { page } = await launchApp()
  await newDocumentTab(page)
  await closeAllTabs(page)
  const blank = await engineOptions(page)

  await page.locator('.left-tool-panel').getByTestId('mold-bonds').click()
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const box = (await canvas.boundingBox())!
  await page.mouse.click(box.x + box.width / 2 - 60, box.y + box.height / 2)
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().bonds.size)).toBe(1)
  const atomScreen = (id: number) => page.evaluate((atomId) => {
    const render = window.ketcher!.editor.render
    const atom = window.ketcher!.editor.struct().atoms.get(atomId)!
    const rect = render.clientArea.getBoundingClientRect()
    return {
      x: rect.left + (atom.pp.x * render.options.microModeScale - render.viewBox.minX) * render.options.zoom,
      y: rect.top + (atom.pp.y * render.options.microModeScale - render.viewBox.minY) * render.options.zoom,
    }
  }, id)
  for (const [atomId, bonds] of [[1, 2], [2, 3]] as const) {
    const point = await atomScreen(atomId)
    await page.mouse.click(point.x, point.y)
    await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().bonds.size)).toBe(bonds)
  }
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await page.mouse.move(box.x + 40, box.y + 40)

  const model = await page.evaluate(() => {
    const struct = window.ketcher!.editor.struct()
    const position = (id: number) => struct.atoms.get(id)!.pp
    const length = (a: number, b: number) => Math.hypot(position(a).x - position(b).x, position(a).y - position(b).y)
    const angle = (a: number, center: number, b: number) => {
      const u = { x: position(a).x - position(center).x, y: position(a).y - position(center).y }
      const v = { x: position(b).x - position(center).x, y: position(b).y - position(center).y }
      return Math.acos((u.x * v.x + u.y * v.y) / (Math.hypot(u.x, u.y) * Math.hypot(v.x, v.y))) * 180 / Math.PI
    }
    return { lengths: [length(0, 1), length(1, 2), length(2, 3)], angles: [angle(0, 1, 2), angle(1, 2, 3)] }
  })
  const raw = await measureCanvas(page)
  const metrics = metricsOf(raw)
  await screenshotEvidence(page, 'first-stroke-canvas.png')
  await writeEvidence('first-stroke.json', { blank, model, metrics, physical: physicalOf(raw, metrics, 'canvas'), screenScale: raw.screenScale, raw })

  expect(blank.style, '关闭全部后的空白稿').toMatchObject(ACS_1996)
  for (const length of model.lengths) expect(length).toBeCloseTo(1, 3)
  for (const angle of model.angles) expect(angle).toBeCloseTo(120, 1)
  expect(metrics.bondLength).toBe(19.2)
  expect(metrics.lineWidth).toBe(0.8)
  expect(raw.screenScale.x).toBeCloseTo(1.5, 3)
})
