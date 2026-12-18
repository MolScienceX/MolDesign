import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { beforeEach, expect, it, vi } from 'vitest'
import type { OfficeCopyRequest } from '../../shared/desktopContracts'
import { editorService, type CanvasSnapshot } from '../../packages/core/src/ketcher/editorService'
import { createMoldContainer, createOleDocumentContainer } from '../../packages/core/src/services/document/documentPersistence'
import { documentStore } from '../../packages/core/src/services/document/documentStore'
import { moldBase64ToBytes, parseMoldContainer } from '../../packages/core/src/services/document/mold/moldContainer'
import { decodeOleContainer } from '../../packages/core/src/services/office/oleContainer'
import { officeService } from '../../packages/core/src/services/office/officeService'
import { getPlatform, initPlatform } from '../../packages/core/src/platform'

vi.mock('../../packages/core/src/ketcher/editorService', () => ({
  editorService: {
    get: vi.fn(),
    hasSelection: vi.fn(() => true),
    selection: vi.fn(() => ({ atoms: [0] })),
    getCanvasSnapshot: vi.fn(),
    getUnsupportedCanvasObjects: vi.fn(),
    getOptions: vi.fn(() => ({})),
    formatKet: vi.fn(),
    getMolfileFromKet: vi.fn(),
    getRxnFromKet: vi.fn(),
    captureCanvasSvg: vi.fn(),
    copyInternal: vi.fn(),
  },
}))

const molecule = { type: 'molecule', atoms: [{ label: 'C', location: [0, 0, 0] }] }
const product = { type: 'molecule', atoms: [{ label: 'O', location: [7, 0, 0] }] }
const arrow = { type: 'arrow', data: { mode: 'open-angle', pos: [{ x: 2, y: 0, z: 0 }, { x: 5, y: 0, z: 0 }] } }
const text = { type: 'text', data: { content: 'unselected annotation' } }
const shape = { type: 'simpleObject' }
const image = { type: 'image' }
const multiTailArrow = { type: 'multi-tailed-arrow' }
const selectionKet = JSON.stringify({
  root: { nodes: [{ $ref: 'mol0' }] },
  mol0: molecule,
})
const reactionKet = JSON.stringify({
  root: { nodes: [{ $ref: 'mol0' }, { $ref: 'mol1' }, arrow] },
  mol0: molecule,
  mol1: product,
})
const selectionSvg = '<svg xmlns="http://www.w3.org/2000/svg"><text>selected C</text></svg>'
const reactionSvg = '<svg xmlns="http://www.w3.org/2000/svg"><text>C → O</text></svg>'
const presentation: CanvasSnapshot['presentation'] = {
  overrides: { mol: 'mol0', atoms: { 0: '#ff0000' }, bonds: {} },
  highlights: [],
  brackets: [{ id: 'b1', kind: 'square', x1: -1, y1: -1, x2: 1, y2: 1 }],
}
const sourceId = 'fe986a63-f31d-4dab-831d-056f374bdac7'
const copyToOffice = vi.fn<(payload: OfficeCopyRequest) => Promise<'ole' | 'static'>>()
const onError = vi.fn()

function setActiveCanvas(atoms: number, reaction = false, objects = {
  texts: 0, simpleObjects: 0, images: 0, multitailArrows: 0,
}) {
  vi.mocked(editorService.get).mockReturnValue({
    containsReaction: () => reaction,
    editor: { struct: () => ({ atoms: { size: atoms } }) },
  } as unknown as ReturnType<typeof editorService.get>)
  vi.mocked(editorService.getUnsupportedCanvasObjects).mockReturnValue(objects)
}

function setSnapshot(ket: string, scope: CanvasSnapshot['scope']) {
  vi.mocked(editorService.hasSelection).mockReturnValue(scope === 'selection')
  vi.mocked(editorService.getCanvasSnapshot).mockResolvedValue({ ket, scope, presentation, dropped: 0 })
}

function readContainer(base64: string) {
  const bytes = moldBase64ToBytes(base64)
  const { ket, manifest, styling, brackets, warnings } = parseMoldContainer(bytes)
  const files = unzipSync(bytes)
  return { ket, manifest, styling, brackets, warnings, files }
}

function readOle(ole: string | undefined) {
  if (ole === undefined) throw new Error('Missing embedded OLE payload')
  const base64 = decodeOleContainer(ole)
  if (base64 === null) throw new Error('Missing OLE container prefix')
  return readContainer(base64)
}

beforeEach(() => {
  vi.clearAllMocks()
  const platform = getPlatform()
  initPlatform({
    ...platform,
    clipboard: { ...platform.clipboard, fingerprint: undefined },
    office: { ...platform.office!, copyToOffice },
  })
  copyToOffice.mockResolvedValue('ole')
  Object.assign(documentStore, {
    activeTabId: 'source-tab',
    documentId: sourceId,
    created: '2026-11-01T00:00:00.000Z',
    documentStyle: { showStereoFlags: true },
    pluginData: [],
    errorHandler: onError,
  })
  setActiveCanvas(1)
  setSnapshot(selectionKet, 'selection')
  vi.mocked(editorService.formatKet).mockImplementation(async (_ket, format) => 'exchange:' + format)
  vi.mocked(editorService.getMolfileFromKet).mockImplementation(async (_ket, version = 'v3000') => 'MOL:' + version)
  vi.mocked(editorService.getRxnFromKet).mockImplementation(async (ket, version = 'v2000') => {
    if (ket === selectionKet) throw new Error('No reaction arrow in copied molecule')
    return 'RXN:' + version
  })
  vi.mocked(editorService.captureCanvasSvg).mockImplementation(async (ket?: string) =>
    ket === reactionKet ? reactionSvg : selectionSvg)
  vi.mocked(editorService.copyInternal).mockResolvedValue(undefined)
})

it('反应画布中只复制所选分子，预览和外层、嵌入通用载荷均来自所选 KET', async () => {
  setActiveCanvas(2, true, { texts: 1, simpleObjects: 1, images: 1, multitailArrows: 1 })
  vi.mocked(editorService.getOptions).mockReturnValue({ zoom: 2, microModeScale: 33, lineattr: {} } as ReturnType<typeof editorService.getOptions>)

  await expect(officeService.copyToOffice()).resolves.toBe('ole')

  expect(copyToOffice).toHaveBeenCalledOnce()
  const payload = copyToOffice.mock.calls[0][0]
  expect(payload).toMatchObject({ Ket: selectionKet, Mol: 'MOL:v2000', Svg: selectionSvg, Rxn: undefined })
  const embedded = readOle(payload.OleKet)
  expect(embedded.ket).toBe(selectionKet)
  expect(embedded.manifest.extensions.style).toEqual({ showStereoFlags: true })
  expect.soft(embedded.manifest.payload).toMatchObject({ file: 'structure.mol', format: 'mol-v3000', omitted: [] })
  expect(strFromU8(embedded.files['structure.mol'])).toBe('MOL:v3000')
  expect(strFromU8(embedded.files['previews/preview.svg'])).toBe(selectionSvg)
  expect(embedded.files['reaction.rxn']).toBeUndefined()
  expect(embedded.styling).toMatchObject(presentation.overrides)
  expect(embedded.brackets).toEqual(presentation.brackets)
  expect(embedded.warnings).toEqual([])
  expect(editorService.captureCanvasSvg).toHaveBeenCalledExactlyOnceWith(selectionKet, presentation)
  expect(editorService.getRxnFromKet).not.toHaveBeenCalled()
  expect(vi.mocked(editorService.getMolfileFromKet).mock.calls.map(([ket, version = 'v3000']) => [ket, version]))
    .toEqual([[selectionKet, 'v2000'], [selectionKet, 'v3000']])
})

it('仅在旧 Office 选区对象忽略已知引擎键，仍报告未知项和不合法的文档字段', async () => {
  const files = unzipSync(moldBase64ToBytes(await createMoldContainer(selectionSvg, selectionKet, { brackets: [] })))
  const manifest = JSON.parse(strFromU8(files['manifest.json']))
  const runtime = { microModeScale: 19.2, zoom: 1.5, lineattr: {}, showAtomIds: false }
  const context = { legacyOfficeOptionKeys: new Set([...Object.keys(runtime), 'bondLength']) }
  const pack = (overrides = {}) => {
    manifest.extensions.style = { ...runtime, bondLength: 14.4, ...overrides }
    return zipSync({ ...files, 'manifest.json': strToU8(JSON.stringify(manifest)) })
  }
  expect(parseMoldContainer(pack()).warnings.join()).toContain('4 个')
  const legacy = parseMoldContainer(pack(), context)
  expect(legacy.warnings).toEqual([])
  expect(legacy.style).toEqual({ bondLength: 14.4 })
  const invalid = parseMoldContainer(pack({ bondLength: -1, unknownKey: true }), context)
  expect(invalid.warnings.join()).toContain('2 个')
  expect(invalid.style).toBeUndefined()
})

it('只复制独立括号时外层和内嵌快照均不泄漏源稿分子', async () => {
  const ket = JSON.stringify({ root: { nodes: [] } })
  setActiveCanvas(7)
  setSnapshot(ket, 'selection')

  await expect(officeService.copyToOffice()).resolves.toBe('ole')

  const payload = copyToOffice.mock.calls[0][0]
  expect(payload.Ket).toBe(ket)
  expect(payload.Mol).toBeUndefined()
  expect(payload.Sdf).toBeUndefined()
  expect(editorService.formatKet).not.toHaveBeenCalled()
  const embedded = readOle(payload.OleKet)
  expect(embedded.ket).toBe(ket)
  expect(embedded.brackets).toEqual(presentation.brackets)
  expect(embedded.files['structure.mol']).toBeUndefined()
})

it.each([0, 1])('反应快照保留两种 RXN，活动画布原子数为 %d', async (liveAtoms) => {
  setActiveCanvas(liveAtoms)
  setSnapshot(reactionKet, 'document')

  await expect(officeService.copyCanvas()).resolves.toBe('ole')

  const payload = copyToOffice.mock.calls[0][0]
  expect(payload).toMatchObject({ Ket: reactionKet, Mol: undefined, Rxn: 'RXN:v2000', Svg: reactionSvg })
  const embedded = readOle(payload.OleKet)
  expect(embedded.ket).toBe(reactionKet)
  expect.soft(editorService.getMolfileFromKet).not.toHaveBeenCalled()
  expect.soft(vi.mocked(editorService.getRxnFromKet).mock.calls.map(([ket, version = 'v2000']) => [ket, version]))
    .toEqual([[reactionKet, 'v2000'], [reactionKet, 'v3000']])
  expect(embedded.manifest.payload).toMatchObject({ file: 'reaction.rxn', format: 'rxn-v3000', omitted: [] })
  expect(strFromU8(embedded.files['reaction.rxn'])).toBe('RXN:v3000')
  expect(strFromU8(embedded.files['previews/preview.svg'])).toBe(reactionSvg)
  expect(embedded.files['structure.mol']).toBeUndefined()
})

it('只选图形时嵌入包保留原图形和预览，略过通用结构转换', async () => {
  const graphicsKet = JSON.stringify({ root: { nodes: [shape] } })
  const svg = '<svg><rect width="10" height="10"/></svg>'
  const embedded = readOle(await createOleDocumentContainer(svg, graphicsKet, { brackets: [] }))

  expect(embedded.ket).toBe(graphicsKet)
  expect(strFromU8(embedded.files['previews/preview.svg'])).toBe(svg)
  expect.soft(embedded.manifest.payload).toBeUndefined()
  expect.soft(embedded.files['structure.mol']).toBeUndefined()
  expect(editorService.getMolfileFromKet).not.toHaveBeenCalled()
  expect(editorService.getRxnFromKet).not.toHaveBeenCalled()
  expect(onError).not.toHaveBeenCalled()
})

it('全图容器从主节点识别原子和实际图形，忽略未引用定义及活动画布', async () => {
  const ket = JSON.stringify({
    root: { nodes: [{ $ref: 'mol0' }, text, { $ref: 'shape0' }, image, multiTailArrow] },
    mol0: molecule,
    shape0: shape,
    orphanArrow: arrow,
  })
  setSnapshot(ket, 'document')
  setActiveCanvas(0)
  const saved = readContainer(await createMoldContainer())

  expect(saved.ket).toBe(ket)
  expect.soft(saved.manifest.payload).toMatchObject({
    file: 'structure.mol', omitted: ['texts', 'simpleObjects', 'images', 'multitailArrows'],
  })
  expect(editorService.getMolfileFromKet).toHaveBeenCalledExactlyOnceWith(ket)
  expect(editorService.getRxnFromKet).not.toHaveBeenCalled()
  expect(editorService.captureCanvasSvg).toHaveBeenCalledExactlyOnceWith(ket, expect.objectContaining({
    overrides: presentation.overrides, brackets: presentation.brackets,
  }))
})

it.each([false, true])('反应转换失败后只在通用副本移除所选反应节点，MOL 也失败为 %s', async (molFails) => {
  const ket = JSON.stringify({
    root: { nodes: [{ $ref: 'mol0' }, { $ref: 'arrow0' }, { type: 'plus', location: [1, 0, 0] }, text] },
    mol0: molecule,
    arrow0: arrow,
  })
  setActiveCanvas(2, true, { texts: 1, simpleObjects: 1, images: 0, multitailArrows: 0 })
  vi.mocked(editorService.getRxnFromKet).mockRejectedValueOnce(new Error('RXN conversion failed'))
  if (molFails) vi.mocked(editorService.getMolfileFromKet).mockRejectedValueOnce(new Error('MOL conversion failed'))

  const saved = readOle(await createOleDocumentContainer(reactionSvg, ket, { brackets: [] }))

  expect(saved.ket).toBe(ket)
  expect(strFromU8(saved.files['previews/preview.svg'])).toBe(reactionSvg)
  expect(editorService.getRxnFromKet).toHaveBeenCalledExactlyOnceWith(ket, 'v3000')
  expect(editorService.getMolfileFromKet).toHaveBeenCalledOnce()
  const [fallbackKet] = vi.mocked(editorService.getMolfileFromKet).mock.calls[0]
  expect(JSON.parse(fallbackKet).root.nodes).toEqual([{ $ref: 'mol0' }, text])
  if (molFails) {
    expect(saved.manifest.payload).toBeUndefined()
    expect(onError).toHaveBeenCalledOnce()
  } else {
    expect(saved.manifest.payload).toMatchObject({ file: 'structure.mol', omitted: ['texts', 'arrows'] })
    expect(strFromU8(saved.files['structure.mol'])).toBe('MOL:v3000')
    expect(onError).not.toHaveBeenCalled()
  }
})

it('快照容器在异步转换结束时保留源标签的身份和样式', async () => {
  vi.mocked(editorService.getMolfileFromKet).mockImplementationOnce(async () => {
    Object.assign(documentStore, {
      activeTabId: 'other-tab',
      documentId: null,
      created: null,
      documentStyle: { showStereoFlags: false },
    })
    return 'MOL:v3000'
  })

  const saved = readOle(await createOleDocumentContainer(selectionSvg, selectionKet, undefined, presentation))

  expect(saved.ket).toBe(selectionKet)
  expect(saved.manifest.document.id).toBe(sourceId)
  expect(saved.manifest.extensions).toMatchObject({ style: { showStereoFlags: true } })
  expect(documentStore.documentId).toBeNull()
})

it('Office 请求过期时取消写入，不给另一个标签分配文档 ID', async () => {
  vi.mocked(editorService.getMolfileFromKet).mockResolvedValueOnce('MOL:v2000').mockImplementationOnce(async () => {
    Object.assign(documentStore, { activeTabId: 'other-tab', documentId: null, created: null })
    setActiveCanvas(0)
    return 'MOL:v3000'
  })

  await expect(officeService.copyToOffice()).rejects.toThrow('文档或选区已更改')
  expect(editorService.getMolfileFromKet).toHaveBeenCalledTimes(2)
  expect(editorService.copyInternal).not.toHaveBeenCalled()
  expect(copyToOffice).not.toHaveBeenCalled()
  expect(documentStore.documentId).toBeNull()
})
