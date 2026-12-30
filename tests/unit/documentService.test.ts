import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { binaryPlugin, conformers, coordinates, sampleKet, sampleMold } from '../fixtures/pluginMold'
import type { AlignedPresentation } from '../../packages/core/src/services/document/presentationIds'
import type { DocumentContent, DocumentFiles, DocumentReference } from '../../packages/core/src/platform/documents'

const mocks = vi.hoisted(() => ({
  editor: {
    init: vi.fn(),
    get: vi.fn(),
    getKet: vi.fn(),
    getCanvasSnapshot: vi.fn(),
    getMolfile: vi.fn(),
    getSmiles: vi.fn(),
    getRxn: vi.fn(),
    getRxnFromKet: vi.fn(),
    getMolfileFromKet: vi.fn(),
    containsReaction: vi.fn(),
    getUnsupportedCanvasObjects: vi.fn(),
    clear: vi.fn(),
    clearHistory: vi.fn(),
    convertDocument: vi.fn(),
    setMolecule: vi.fn(),
    captureCanvasSvg: vi.fn(),
    applyOptions: vi.fn(),
    getOptions: vi.fn(() => ({})),
    applyColorOverrides: vi.fn(),
    getHighlights: vi.fn(),
    setHighlights: vi.fn(),
    isBlank: vi.fn(),
  },
  generateImage: vi.fn(),
  requestUnsaved: vi.fn(),
}))

vi.mock('../../packages/core/src/ketcher/editorService', () => ({
  editorService: mocks.editor,
}))
vi.mock('../../packages/core/src/services/document/presentationIds', () => ({
  alignToKet: (_struct: unknown, _ket: string, presentation: AlignedPresentation) => ({ ...presentation, dropped: 0 }),
  alignFromKet: (_ket: string, _struct: unknown, presentation: AlignedPresentation) => ({ ...presentation, dropped: 0 }),
}))
vi.mock('../../packages/core/src/services/document/unsavedChangesService', () => ({
  unsavedChangesService: { request: mocks.requestUnsaved },
}))

const desktopApi = {
  isWriteAuthorized: vi.fn(),
  openFileDialog: vi.fn(),
  saveFileDialog: vi.fn(),
  readFile: vi.fn(),
  readBinaryFile: vi.fn(),
  writeFile: vi.fn(),
  writeBinaryFile: vi.fn(),
  setDirty: vi.fn(),
  getRecentFiles: vi.fn(),
      getRecentTemplates: async () => [],
      setRecentTemplates: async () => undefined,
  clearRecentFiles: vi.fn(),
  commitOleSession: vi.fn(),
  openOleSession: vi.fn(),
  closeOleSession: vi.fn(),
  onOpenWith: vi.fn(),
  onMenuAction: vi.fn(),
}

let documentService: typeof import('../../packages/core/src/services/document/documentService').documentService
let errors: string[]
const confirmDialog = vi.fn()

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

function saveSelection(path: string, formatIndex = 1) {
  return { path, formatIndex }
}

function saveSelectionByFormat(path: string, label: string) {
  const [, filters] = desktopApi.saveFileDialog.mock.lastCall as [string, Array<{ name: string }>]
  const formatIndex = filters.findIndex((filter) => filter.name.startsWith(label))
  if (formatIndex < 0) throw new Error(`保存对话框缺少 ${label} 格式`)
  return saveSelection(path, formatIndex)
}

beforeEach(async () => {
  vi.resetModules()
  vi.resetAllMocks()
  desktopApi.isWriteAuthorized.mockResolvedValue(true)
  errors = []
  mocks.editor.get.mockReturnValue({
    editor: { struct: () => ({ atoms: { size: 3 }, isBlank: mocks.editor.isBlank }) },
    generateImage: mocks.generateImage,
    containsReaction: mocks.editor.containsReaction,
  })
  mocks.editor.isBlank.mockReturnValue(true)
  mocks.editor.containsReaction.mockReturnValue(false)
  mocks.editor.getKet.mockResolvedValue(JSON.stringify({ root: { nodes: [] } }))
  mocks.editor.getMolfile.mockImplementation((version: string) => {
    if (mocks.editor.containsReaction()) {
      return Promise.reject(new Error('The structure cannot be saved as *.MOL due to reaction arrows.'))
    }
    return Promise.resolve(`${version}-content`)
  })
  mocks.editor.getRxn.mockResolvedValue('rxn-content')
  mocks.editor.getSmiles.mockResolvedValue('CCO')
  mocks.editor.getRxnFromKet.mockImplementation((ket: string, version: string) => mocks.editor.getRxn(ket, version))
  mocks.editor.getMolfileFromKet.mockResolvedValue('degraded-v3000-content')
  mocks.editor.getUnsupportedCanvasObjects.mockReturnValue({
    texts: 0,
    simpleObjects: 0,
    images: 0,
    multitailArrows: 0,
  })
  mocks.editor.convertDocument.mockResolvedValue('converted-ket')
  mocks.editor.setMolecule.mockResolvedValue(undefined)
  mocks.editor.captureCanvasSvg.mockReturnValue('svg-content')
  mocks.editor.getHighlights.mockReturnValue([])
  mocks.generateImage.mockResolvedValue({ text: vi.fn().mockResolvedValue('svg-content') })
  mocks.requestUnsaved.mockResolvedValue('discard')
  confirmDialog.mockReturnValue(true)
  desktopApi.writeFile.mockResolvedValue(undefined)
  desktopApi.writeBinaryFile.mockResolvedValue(undefined)
  desktopApi.setDirty.mockResolvedValue(undefined)
  desktopApi.commitOleSession.mockResolvedValue(undefined)
  desktopApi.closeOleSession.mockResolvedValue(undefined)
  vi.stubGlobal('document', { title: '' })
  vi.stubGlobal('window', { desktopApi, confirm: confirmDialog })
  documentService = (
    await import('../../packages/core/src/services/document/documentService')
  ).documentService
  // 真实运行时由 documentTabs.registerEditor 建立绑定；这里模拟"编辑器已绑定活动标签"。
  const store = (
    await import('../../packages/core/src/services/document/documentStore')
  ).documentStore
  store.boundEditorTabId = store.activeTabId
  mocks.editor.getCanvasSnapshot.mockImplementation(async () => ({
    scope: 'document',
    ket: await mocks.editor.getKet(),
    presentation: { overrides: store.colorOverrides, highlights: mocks.editor.getHighlights(), brackets: store.bracketObjects },
    dropped: 0,
  }))
  // 有损格式确认改用应用内确认框：默认确认，个别用例改为取消。
  const { confirmService } = await import('../../packages/core/src/services/confirmService')
  confirmService.request = vi.fn(async () => true)
  const { initPlatform } = await import('../../packages/core/src/platform')
  const { createElectronPlatform } = await import('../../shells/electron/renderer/electronPlatform')
  initPlatform(createElectronPlatform())
  documentService.configure({ onError: (message) => errors.push(message) })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('无路径的授权文档按显示名解包，同名重新授权后只写回选中的句柄', async () => {
  const { getPlatform, initPlatform } = await import('../../packages/core/src/platform')
  const { documentStore } = await import('../../packages/core/src/services/document/documentStore')
  const ref = { id: 'provider:231', displayName: '构象.mold' }
  const renewed = { id: 'provider:874', displayName: ref.displayName }
  const source = { content: Buffer.from(sampleMold()).toString('base64'), encoding: 'base64' as const }
  const chooseTarget = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({ ref: renewed, formatIndex: 0 })
  const stored = new Map<string, DocumentContent>([[ref.id, source]])
  const commit = deferred<void>()
  const write = vi.fn(async (target: DocumentReference, payload: DocumentContent) => {
    await commit.promise
    stored.set(target.id, { ...payload })
  })
  const read = vi.fn(async ({ id }: DocumentReference) => {
    const record = stored.get(id)
    if (!record) throw new Error('文件端口找不到已提交的引用')
    return record
  })
  const share = vi.fn().mockResolvedValue(true)
  initPlatform({ ...getPlatform(), dialogs: undefined, files: undefined, documents: {
    open: async () => ({ ref, ...source }), read, write, share,
    canWrite: async (file) => file.id === renewed.id, chooseTarget, same: (a, b) => a.id === b.id, onOpen: () => () => undefined,
  } })
  mocks.editor.getKet.mockResolvedValue(sampleKet)
  expect(await documentService.openDocument()).toBe(true)
  expect(documentService.getState()).toMatchObject({ filePath: null, documentName: ref.displayName })
  expect(documentStore.documentRef).toEqual(ref)
  documentService.markDirty()
  expect(await documentService.save()).toBe(false)
  expect(write).not.toHaveBeenCalled()
  expect(documentService.getState().dirty).toBe(true)
  expect(await documentService.share()).toBe(true)
  expect(documentService.getState().dirty).toBe(true)
  expect(share.mock.calls[0][0]).toBe(ref.displayName)
  const saving = documentService.save()
  await vi.waitFor(() => expect(write).toHaveBeenCalledOnce())
  expect(read).not.toHaveBeenCalled()
  expect(stored.has(renewed.id)).toBe(false)
  expect(documentStore.documentRef).toEqual(ref)
  expect(documentService.getState().dirty).toBe(true)
  commit.resolve()
  expect(await saving).toBe(true)
  expect(documentStore.documentRef).toEqual(renewed)
  expect(documentService.getState().dirty).toBe(false)
  expect(await documentService.save()).toBe(true)
  expect(chooseTarget).toHaveBeenCalledTimes(2)
  expect(write.mock.calls.map(([target]) => target)).toEqual([renewed, renewed])
  expect(read.mock.calls.map(([target]) => target)).toEqual([renewed, renewed])
  expect(stored.get(ref.id)).toEqual(source)
  expect(stored.get(renewed.id)).toEqual(write.mock.calls[1][1])
  const saved = unzipSync(Buffer.from(stored.get(renewed.id)!.content, 'base64'))
  expect(saved[coordinates]).toEqual(conformers().files[coordinates])

  const finishRead = deferred<void>()
  read.mockImplementationOnce(async ({ id }) => {
    await finishRead.promise
    return stored.get(id)!
  })
  documentService.markDirty()
  const beforeRead = documentStore.revision
  const closeAfterRead = documentService.saveAllAndClose()
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(3))
  documentService.markDirty()
  finishRead.resolve()

  await expect(closeAfterRead).resolves.toBe(false)
  expect(documentStore.revision).toBeGreaterThan(beforeRead)
  expect(documentStore.history.atSavePoint).toBe(false)
  expect(documentService.getState().dirty).toBe(true)
  expect(write).toHaveBeenLastCalledWith(renewed, expect.any(Object))
  expect(chooseTarget).toHaveBeenCalledTimes(2)
  expect(stored.get(ref.id)).toEqual(source)
})

it.each(['空回执', '无法回读', '正文不一致', '编码不一致'] as const)('F-090 自定义文件端口%s时保留工作稿且不准关闭', async (failure) => {
  const { getPlatform, initPlatform } = await import('../../packages/core/src/platform')
  const { documentStore } = await import('../../packages/core/src/services/document/documentStore')
  const ref = { id: 'provider:source', displayName: '试稿.mold' }
  const renewed = { id: 'provider:target', displayName: ref.displayName }
  const source = { content: Buffer.from(sampleMold()).toString('base64'), encoding: 'base64' as const }
  const written = new Map<string, DocumentContent>()
  const write = vi.fn<DocumentFiles['write']>()
  if (failure !== '空回执') {
    write.mockImplementation(async (target, payload) => { written.set(target.id, { ...payload }) })
  }
  const read = vi.fn(async ({ id }: DocumentReference): Promise<DocumentContent> => {
    const payload = written.get(id)
    if (!payload || failure === '无法回读') throw new Error('目标暂不可读')
    return failure === '正文不一致' ? { ...payload, content: payload.content + 'different' } : { ...payload, encoding: undefined }
  })
  const chooseTarget = vi.fn(async () => ({ ref: renewed, formatIndex: 0 }))
  initPlatform({ ...getPlatform(), dialogs: undefined, files: undefined, documents: {
    open: async () => ({ ref, ...source }), read, write,
    canWrite: async ({ id }) => id === renewed.id, chooseTarget, same: (a, b) => a.id === b.id, onOpen: () => () => undefined,
  } })
  mocks.editor.getKet.mockResolvedValue(sampleKet)
  expect(await documentService.openDocument()).toBe(true)
  documentService.markDirty()
  const tab = documentStore.activeTabId
  const revision = documentStore.revision

  await expect(documentService.saveAllAndClose()).resolves.toBe(false)
  expect(write.mock.calls.map(([target]) => target)).toEqual([renewed])
  expect(read.mock.calls.map(([target]) => target)).toEqual(failure === '空回执' ? [] : [renewed])
  expect(chooseTarget).toHaveBeenCalledOnce()
  expect(documentStore).toMatchObject({ documentRef: ref, activeTabId: tab, revision, dirty: true })
})

describe('documentService 命令串行化', () => {
  it('嵌入对象普通保存保留宿主原状，确认关闭后才写回', async () => {
    documentService.setOleSession('wps-test-session')
    documentService.markDirty()
    await expect(documentService.save()).resolves.toBe(false)
    expect(errors.join('\n')).toContain('关闭编辑窗口并确认保存后，才会更新宿主中的分子对象。')
    expect(desktopApi.commitOleSession).not.toHaveBeenCalled()
    expect(documentService.getState().dirty).toBe(true)
    await expect(documentService.saveAllAndClose()).resolves.toBe(true)
    expect(desktopApi.commitOleSession).toHaveBeenCalledTimes(1)
    expect(desktopApi.commitOleSession).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'wps-test-session' }))
    expect(documentService.getState().dirty).toBe(false)
  })

  it('保存对话框期间打开会排队，保存完成后再载入文档', async () => {
    const saveDialog = deferred<ReturnType<typeof saveSelection> | null>()
    desktopApi.saveFileDialog.mockReturnValue(saveDialog.promise)
    desktopApi.openFileDialog.mockResolvedValue({ path: 'queued.mol', content: 'mol-content' })

    const saving = documentService.saveAs()
    await vi.waitFor(() => expect(desktopApi.saveFileDialog).toHaveBeenCalledOnce())
    const opening = documentService.openDocument()
    await Promise.resolve()
    expect(desktopApi.openFileDialog).not.toHaveBeenCalled()
    expect(mocks.editor.convertDocument).not.toHaveBeenCalled()

    saveDialog.resolve(saveSelectionByFormat('structure.mol', 'MOL V3000'))
    await expect(saving).resolves.toBe(true)
    await expect(opening).resolves.toBe(true)

    expect(desktopApi.writeFile).toHaveBeenCalledWith('structure.mol', 'v3000-content')
    expect(mocks.editor.convertDocument).toHaveBeenCalledOnce()
    expect(documentService.getState()).toMatchObject({
      filePath: 'queued.mol',
      documentName: 'queued.mol',
      dirty: false,
      busy: false,
    })
  })

  it('保存对话框 reject 后显示中文错误并可再次重试', async () => {
    documentService.markDirty()
    desktopApi.saveFileDialog
      .mockRejectedValueOnce(new Error('dialog rejected'))
      .mockImplementationOnce(async () => saveSelectionByFormat('retry.mol', 'MOL V3000'))

    await expect(documentService.export('mol-v3000')).resolves.toBe(false)
    expect(errors[0]).toContain('文档操作失败：')
    expect(documentService.getState()).toMatchObject({ dirty: true, busy: false })
    expect(desktopApi.setDirty).toHaveBeenLastCalledWith(true)

    await expect(documentService.export('mol-v3000')).resolves.toBe(true)
    expect(desktopApi.writeFile).toHaveBeenCalledWith('retry.mol', 'v3000-content')
    expect(documentService.getState()).toMatchObject({ dirty: true, busy: false })
  })

  it('未保存确认中的保存作为子步骤执行，不会等待自身队列', async () => {
    documentService.markDirty()
    mocks.requestUnsaved.mockResolvedValue('save')
    desktopApi.saveFileDialog.mockResolvedValue(saveSelection('confirmed.mold', 0))

    // closeAllTabs 经命令队列执行，确认中的保存是其内部子步骤；若等待自身队列会死锁超时
    await expect(documentService.closeAllTabs()).resolves.toBe(true)

    expect(desktopApi.writeBinaryFile).toHaveBeenCalledWith('confirmed.mold', expect.any(String))
    expect(mocks.requestUnsaved).toHaveBeenCalledOnce()
    expect(documentService.getState().tabs.every((tab) => !tab.dirty)).toBe(true)
  })

  it('新建文档的保存只提供原生工程类型并保存完整 ZIP 容器', async () => {
    mocks.editor.getKet.mockResolvedValue(sampleKet)
    desktopApi.saveFileDialog.mockResolvedValue(saveSelection('structure.mold', 0))
    await expect(documentService.save()).resolves.toBe(true)
    const { moldBase64ToBytes, parseMoldContainer } = await import('../../packages/core/src/services/document/mold/moldContainer')
    const base64 = desktopApi.writeBinaryFile.mock.calls[0][1] as string
    const parsed = parseMoldContainer(moldBase64ToBytes(base64))
    expect(desktopApi.saveFileDialog).toHaveBeenCalledWith('未命名.mold', [{ name: '分子设计文档（.mold）', extensions: ['mold'] }])
    expect(desktopApi.writeBinaryFile).toHaveBeenCalledWith('structure.mold', base64)
    expect(parsed.manifest.payload).toMatchObject({ file: 'structure.mol', format: 'mol-v3000' })
    expect(parsed.manifest.generator).toMatchObject({ app: 'MolDesign', ketcher: '3.21.0' })
  })
})

describe('documentService 打开保护', () => {
  it('关闭最后一页后等待新编辑器绑定，再打开文件', async () => {
    const { documentStore, emit } = await import('../../packages/core/src/services/document/documentStore')
    documentStore.boundEditorTabId = 'closed-tab'
    desktopApi.openFileDialog.mockResolvedValue({ path: 'reopened.mold', content: 'source' })

    const opening = documentService.openDocument()
    await vi.waitFor(() => expect(desktopApi.openFileDialog).toHaveBeenCalledOnce())
    expect(mocks.editor.convertDocument).not.toHaveBeenCalled()
    expect(mocks.editor.setMolecule).not.toHaveBeenCalled()

    documentStore.boundEditorTabId = documentStore.activeTabId
    emit()
    await expect(opening).resolves.toBe(true)
    expect(mocks.editor.setMolecule).toHaveBeenCalledExactlyOnceWith('converted-ket')
  })

  it('转换期间继续编辑会中止替换且不清空历史', async () => {
    const conversion = deferred<string>()
    mocks.editor.convertDocument.mockReturnValue(conversion.promise)
    desktopApi.openFileDialog.mockResolvedValue({
      path: 'opened.mold',
      content: 'source',
    })

    const opening = documentService.openDocument()
    await vi.waitFor(() => expect(mocks.editor.convertDocument).toHaveBeenCalled())
    documentService.markDirty()
    conversion.resolve('converted-ket')

    await expect(opening).resolves.toBe(false)
    expect(mocks.editor.setMolecule).not.toHaveBeenCalled()
    expect(mocks.editor.clearHistory).not.toHaveBeenCalled()
    expect(errors).toContain('打开文件已中止：文档在打开过程中发生了更改，当前文档未被替换。')
    expect(documentService.getState()).toMatchObject({
      filePath: null,
      documentName: '未命名',
      dirty: true,
    })
  })

  it('成功应用打开的结构后才清空历史', async () => {
    desktopApi.openFileDialog.mockResolvedValue({
      path: 'opened.mold',
      content: 'source',
    })

    await expect(documentService.openDocument()).resolves.toBe(true)

    expect(mocks.editor.setMolecule).toHaveBeenCalledWith('converted-ket')
    expect(mocks.editor.clearHistory).toHaveBeenCalledOnce()
    expect(documentService.getState()).toMatchObject({
      filePath: 'opened.mold',
      documentName: 'opened.mold',
      dirty: false,
    })
  })

  it('最近文件须显式确认才能保存，取消后保留修改', async () => {
    desktopApi.openFileDialog.mockResolvedValue({ path: 'recent.mol', content: 'mol-content' })
    expect(await documentService.openDocument()).toBe(true)
    documentService.markDirty()
    desktopApi.isWriteAuthorized.mockResolvedValue(false)
    desktopApi.saveFileDialog.mockResolvedValueOnce(null)
    expect(await documentService.save()).toBe(false)
    expect(desktopApi.writeFile).not.toHaveBeenCalled()
    expect(documentService.getState().dirty).toBe(true)
    desktopApi.saveFileDialog.mockImplementationOnce(async () => saveSelectionByFormat('confirmed.mol', 'MOL V2000'))
    expect(await documentService.save()).toBe(true)
    expect(desktopApi.writeFile).toHaveBeenCalledWith('confirmed.mol', expect.any(String))
  })

  it('打开可写 MOL 后原路径按原版本保存', async () => {
    desktopApi.openFileDialog.mockResolvedValue({ path: 'opened.mol', content: 'V2000' })
    await expect(documentService.openDocument()).resolves.toBe(true)
    await expect(documentService.save()).resolves.toBe(true)
    expect(desktopApi.writeFile).toHaveBeenCalledWith('opened.mol', 'v2000-content')
    expect(desktopApi.saveFileDialog).not.toHaveBeenCalled()
  })
})

describe('S01.12 打开到新标签与重复打开检测', () => {
  let unbindEditor: () => void

  beforeEach(async () => {
    const { documentStore } = await import('../../packages/core/src/services/document/documentStore')
    const bind = () => { documentStore.boundEditorTabId = documentStore.activeTabId }
    documentStore.listeners.add(bind)
    unbindEditor = () => documentStore.listeners.delete(bind)
  })

  afterEach(() => {
    unbindEditor()
  })

  it('活动标签有修改时打开文件，新开标签，原标签内容与 dirty 不变', async () => {
    const { documentStore } = await import('../../packages/core/src/services/document/documentStore')
    const originalTabId = documentStore.activeTabId
    documentStore.filePath = 'original.mold'
    documentStore.documentName = 'original.mold'
    documentService.markDirty()
    desktopApi.openFileDialog.mockResolvedValue({ path: 'opened.mold', content: 'source' })

    await expect(documentService.openDocument()).resolves.toBe(true)

    expect(documentStore.tabOrder).toHaveLength(2)
    expect(documentStore.activeTabId).not.toBe(originalTabId)
    expect(documentStore.snapshots.get(originalTabId)).toMatchObject({
      filePath: 'original.mold',
      documentName: 'original.mold',
      dirty: true,
    })
    expect(mocks.requestUnsaved).not.toHaveBeenCalled()
  })

  it('打开已在其他标签打开的文件，切换到该标签', async () => {
    const { documentStore } = await import('../../packages/core/src/services/document/documentStore')
    desktopApi.openFileDialog.mockResolvedValue({ path: 'a.mold', content: 'source' })
    await expect(documentService.openDocument()).resolves.toBe(true)
    const firstTabId = documentStore.activeTabId
    documentStore.editorSessions.mount(firstTabId, { ketcher: {} as never, container: {} as never })
    expect(await documentService.createDocumentTab()).not.toBeNull()
    expect(documentStore.activeTabId).not.toBe(firstTabId)

    const opened = await documentService.openDocument()

    expect(errors).toEqual([])
    expect(opened).toBe(true)
    expect(documentStore.tabOrder).toHaveLength(2)
    expect(documentStore.activeTabId).toBe(firstTabId)
  })

  it('空白标签就地打开且不增加标签数', async () => {
    const { documentStore } = await import('../../packages/core/src/services/document/documentStore')
    const originalTabId = documentStore.activeTabId
    desktopApi.openFileDialog.mockResolvedValue({ path: 'blank.mold', content: 'source' })

    await expect(documentService.openDocument()).resolves.toBe(true)

    expect(documentStore.tabOrder).toHaveLength(1)
    expect(documentStore.activeTabId).toBe(originalTabId)
    expect(documentStore.documentName).toBe('blank.mold')
    expect(mocks.requestUnsaved).not.toHaveBeenCalled()
  })

  it('已有 10 个标签时打开失败且所有标签不变', async () => {
    const { documentStore } = await import('../../packages/core/src/services/document/documentStore')
    documentStore.tabOrder = Array.from({ length: 10 }, (_, index) => `tab-${index + 1}`)
    const originalOrder = [...documentStore.tabOrder]
    const originalTabId = documentStore.activeTabId
    documentService.markDirty()
    desktopApi.openFileDialog.mockResolvedValue({ path: 'full.mold', content: 'source' })

    await expect(documentService.openDocument()).resolves.toBe(false)

    expect(documentStore.tabOrder).toEqual(originalOrder)
    expect(documentStore.activeTabId).toBe(originalTabId)
    expect(documentService.getState().tabs).toHaveLength(10)
    expect(documentService.getState().dirty).toBe(true)
    expect(errors.join('\n')).toContain('最多同时打开 10 个标签页')
  })

  it('转换失败时关闭新标签并回到原标签', async () => {
    const { documentStore } = await import('../../packages/core/src/services/document/documentStore')
    const originalTabId = documentStore.activeTabId
    documentStore.filePath = 'original.mold'
    documentStore.documentName = 'original.mold'
    documentService.markDirty()
    desktopApi.openFileDialog.mockResolvedValue({ path: 'broken.mold', content: 'source' })
    mocks.editor.convertDocument.mockRejectedValue(new Error('convert failed'))

    await expect(documentService.openDocument()).resolves.toBe(false)

    expect(documentStore.tabOrder).toEqual([originalTabId])
    expect(documentStore.activeTabId).toBe(originalTabId)
    expect(documentService.getState()).toMatchObject({
      filePath: 'original.mold',
      documentName: 'original.mold',
      dirty: true,
    })
    expect(mocks.requestUnsaved).not.toHaveBeenCalled()
  })

  it('initialize 依次打开两个待打开引用并产生两个标签', async () => {
    const { documentStore } = await import('../../packages/core/src/services/document/documentStore')
    const editor = mocks.editor.get()
    const first = { id: 'a.mol', displayName: 'a.mol', localPath: 'a.mol' }
    const second = { id: 'b.mol', displayName: 'b.mol', localPath: 'b.mol' }
    mocks.editor.get.mockReturnValue(null)
    await expect(documentService.openReference(first)).resolves.toBe(false)
    await expect(documentService.openReference(second)).resolves.toBe(false)
    expect(documentStore.pendingOpenRefs).toEqual([first, second])
    mocks.editor.get.mockReturnValue(editor)
    desktopApi.readFile.mockResolvedValue('V2000')

    await documentService.initialize()

    expect(documentStore.pendingOpenRefs).toEqual([])
    expect(documentStore.tabOrder).toHaveLength(2)
    expect(documentStore.documentName).toBe('b.mol')
    expect(documentStore.snapshots.get(documentStore.tabOrder[0])).toMatchObject({ documentName: 'a.mol' })
    expect(mocks.editor.convertDocument).toHaveBeenCalledTimes(2)
  })
})

describe('documentService 保存格式守卫', () => {
  it.each([
    ['mol-v3000', 'MOL V3000'],
    ['mol-v2000', 'MOL V2000'],
  ] as const)('含反应时拒绝保存为 %s 并显示中文提示', async (format, label) => {
    mocks.editor.containsReaction.mockReturnValue(true)
    desktopApi.saveFileDialog.mockImplementation(async () => saveSelectionByFormat('reaction.mol', label))

    await expect(documentService.export(format)).resolves.toBe(false)

    expect(errors.join('\n')).toContain('反应结构不能保存为 MOL 单分子文件')
    expect(mocks.editor.getMolfile).not.toHaveBeenCalled()
    expect(desktopApi.writeFile).not.toHaveBeenCalled()
  })

  it('没有反应箭头时拒绝保存为 RXN', async () => {
    desktopApi.saveFileDialog.mockImplementation(async () => saveSelectionByFormat('molecule.rxn', 'RXN'))

    await expect(documentService.export('rxn')).resolves.toBe(false)

    expect(errors.join('\n')).toContain('当前文档没有反应箭头，不能保存为 RXN 反应文件')
    expect(mocks.editor.getRxn).not.toHaveBeenCalled()
    expect(desktopApi.writeFile).not.toHaveBeenCalled()
  })

  it('正常反应仍可保存为 RXN', async () => {
    mocks.editor.containsReaction.mockReturnValue(true)
    desktopApi.saveFileDialog.mockImplementation(async () => saveSelectionByFormat('reaction.rxn', 'RXN'))

    await expect(documentService.export('rxn')).resolves.toBe(true)

    expect(desktopApi.writeFile).toHaveBeenCalledWith('reaction.rxn', 'rxn-content')
  })

  it('包含不可保存对象时，取消确认不写文件且保留脏状态', async () => {
    documentService.markDirty()
    mocks.editor.getUnsupportedCanvasObjects.mockReturnValue({
      texts: 2,
      simpleObjects: 1,
      images: 0,
      multitailArrows: 0,
    })
    confirmDialog.mockReturnValue(false)
    const { confirmService } = await import('../../packages/core/src/services/confirmService')
    vi.mocked(confirmService.request).mockResolvedValue(false)
    desktopApi.saveFileDialog.mockImplementation(async () => saveSelectionByFormat('objects.mol', 'MOL V3000'))

    await expect(documentService.export('mol-v3000')).resolves.toBe(false)

    expect(confirmService.request).toHaveBeenCalledWith(expect.objectContaining({
      message: expect.stringContaining('文本 ×2、图形 ×1'),
    }))
    expect(desktopApi.writeFile).not.toHaveBeenCalled()
    expect(documentService.getState()).toMatchObject({ filePath: null, dirty: true })
  })

  it('确认后才按有损格式保存，完整文档格式不提示', async () => {
    mocks.editor.getUnsupportedCanvasObjects.mockReturnValue({
      texts: 1,
      simpleObjects: 0,
      images: 1,
      multitailArrows: 0,
    })
    desktopApi.saveFileDialog.mockImplementationOnce(async () => saveSelectionByFormat('objects.mol', 'MOL V3000'))
    const { confirmService } = await import('../../packages/core/src/services/confirmService')

    await expect(documentService.export('mol-v3000')).resolves.toBe(true)
    expect(confirmService.request).toHaveBeenCalledOnce()

    vi.mocked(confirmService.request).mockClear()
    desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection('objects.mold', 0))
    await expect(documentService.save()).resolves.toBe(true)
    expect(confirmService.request).not.toHaveBeenCalled()
  })
})

describe('S01.10 D1 保存与导出语义', () => {
  it('普通文档另存为时第一个格式是 .mold', async () => {
    desktopApi.saveFileDialog.mockResolvedValue(null)

    await expect(documentService.saveAs()).resolves.toBe(false)

    const [, filters] = desktopApi.saveFileDialog.mock.calls[0]
    expect(filters[0].extensions[0]).toBe('mold')
  })

  it.each([
    ['另存为 MOL', () => documentService.saveAs()],
    ['导出 MOL V3000', () => documentService.export('mol-v3000')],
  ])('%s 写出副本后保留文档名与未保存状态', async (_label, saveCopy) => {
    desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection('a.mold', 0))
    await expect(documentService.save()).resolves.toBe(true)
    documentService.markDirty()
    expect(documentService.getState()).toMatchObject({ filePath: 'a.mold', documentName: 'a.mold', dirty: true })
    desktopApi.saveFileDialog.mockImplementation(async (_name: string, filters: Array<{ name: string }>) => {
      const formatIndex = filters.findIndex((filter) => filter.name.startsWith('MOL V3000'))
      if (formatIndex < 0) throw new Error('保存对话框缺少 MOL V3000 格式')
      return saveSelection('copy.mol', formatIndex)
    })

    await expect(saveCopy()).resolves.toBe(true)

    expect(desktopApi.writeFile).toHaveBeenCalledWith('copy.mol', 'v3000-content')
    expect(documentService.getState()).toMatchObject({ filePath: 'a.mold', documentName: 'a.mold', dirty: true })
  })

  it('另存为列表不含 SVG 或 PNG', async () => {
    desktopApi.saveFileDialog.mockResolvedValue(null)

    await expect(documentService.saveAs()).resolves.toBe(false)

    const [, filters] = desktopApi.saveFileDialog.mock.calls[0] as [string, Array<{ extensions: string[] }>]
    const extensions = filters.flatMap((filter) => filter.extensions)
    expect(extensions.filter((extension) => extension === 'svg' || extension === 'png')).toEqual([])
  })

  it('另存为 .mold 改绑并清除未保存标记', async () => {
    const { documentStore } = await import('../../packages/core/src/services/document/documentStore')
    documentService.markDirty()
    desktopApi.saveFileDialog.mockImplementation(async () => saveSelectionByFormat('native.mold', '分子设计文档'))

    await expect(documentService.saveAs()).resolves.toBe(true)

    expect(desktopApi.writeBinaryFile).toHaveBeenCalledWith('native.mold', expect.any(String))
    expect(documentStore.documentRef).toMatchObject({ id: 'native.mold' })
    expect(documentStore.documentFormat).toBe('mold')
    expect(documentService.getState()).toMatchObject({ filePath: 'native.mold', documentName: 'native.mold', dirty: false })
  })

  const bracket = { id: 'bracket1', kind: 'square' as const, x1: 0, y1: 0, x2: 40, y2: 40 }

  it('导出带括号的文档为 CDXML 时可取消且不写入', async () => {
    const { documentStore } = await import('../../packages/core/src/services/document/documentStore')
    const { confirmService } = await import('../../packages/core/src/services/confirmService')
    documentStore.bracketObjects = [bracket]
    documentService.markDirty()
    desktopApi.saveFileDialog.mockImplementation(async () => saveSelectionByFormat('copy.cdxml', 'ChemDraw XML'))
    vi.mocked(confirmService.request).mockResolvedValueOnce(false)

    await expect(documentService.export('cdxml')).resolves.toBe(false)

    expect(confirmService.request).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('括号') }))
    expect(desktopApi.writeFile).not.toHaveBeenCalled()
    expect(documentService.getState().dirty).toBe(true)
  })

  it('无损保存已打开的 MOL 会写回并清除未保存标记', async () => {
    const { confirmService } = await import('../../packages/core/src/services/confirmService')
    const choose = vi.spyOn(confirmService, 'choose')
    desktopApi.openFileDialog.mockResolvedValue({ path: 'source.mol', content: 'V2000' })
    await expect(documentService.openDocument()).resolves.toBe(true)
    documentService.markDirty()

    await expect(documentService.save()).resolves.toBe(true)

    expect(choose).not.toHaveBeenCalled()
    expect(desktopApi.writeFile).toHaveBeenCalledWith('source.mol', 'v2000-content')
    expect(documentService.getState()).toMatchObject({ filePath: 'source.mol', documentName: 'source.mol', dirty: false })
  })

  it.each(['write', 'cancel', 'mold'] as const)('有损写回的三选一处理 %s', async (choice) => {
    const { documentStore } = await import('../../packages/core/src/services/document/documentStore')
    const { confirmService } = await import('../../packages/core/src/services/confirmService')
    const choose = vi.spyOn(confirmService, 'choose').mockResolvedValueOnce(choice)
    desktopApi.openFileDialog.mockResolvedValue({ path: 'source.mol', content: 'V2000' })
    await expect(documentService.openDocument()).resolves.toBe(true)
    documentStore.bracketObjects = [bracket]
    documentService.markDirty()
    desktopApi.saveFileDialog.mockResolvedValue(saveSelection('source.mold', 0))

    await expect(documentService.save()).resolves.toBe(choice !== 'cancel')

    expect(choose).toHaveBeenCalledWith(expect.objectContaining({
      message: expect.stringContaining('括号'),
      options: [
        expect.objectContaining({ id: 'mold', primary: true }),
        expect.objectContaining({ id: 'write' }),
        expect.objectContaining({ id: 'cancel' }),
      ],
    }))
    if (choice === 'mold') {
      expect(desktopApi.saveFileDialog).toHaveBeenCalledWith('source.mold', [{ name: '分子设计文档（.mold）', extensions: ['mold'] }])
      expect(desktopApi.writeBinaryFile).toHaveBeenCalledWith('source.mold', expect.any(String))
      expect(desktopApi.writeFile).not.toHaveBeenCalled()
      expect(documentService.getState()).toMatchObject({ filePath: 'source.mold', dirty: false })
    } else {
      if (choice === 'write') expect(desktopApi.writeFile).toHaveBeenCalledWith('source.mol', 'v2000-content')
      else expect(desktopApi.writeFile).not.toHaveBeenCalled()
      expect(desktopApi.saveFileDialog).not.toHaveBeenCalled()
      expect(desktopApi.writeBinaryFile).not.toHaveBeenCalled()
      expect(documentStore.bracketObjects).toEqual([bracket])
      expect(documentService.getState()).toMatchObject({ filePath: 'source.mol', documentName: 'source.mol', dirty: true })
    }
  })

  it('写入失败时保留原绑定和未保存状态', async () => {
    const { documentStore } = await import('../../packages/core/src/services/document/documentStore')
    desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection('original.mold', 0))
    await expect(documentService.save()).resolves.toBe(true)
    documentService.markDirty()
    const { documentRef, documentFormat } = documentStore
    desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection('failed.mold', 0))
    desktopApi.writeBinaryFile.mockRejectedValueOnce(new Error('write failed'))

    await expect(documentService.saveAs()).resolves.toBe(false)

    expect(desktopApi.writeBinaryFile).toHaveBeenLastCalledWith('failed.mold', expect.any(String))
    expect(documentStore).toMatchObject({ documentRef, documentFormat })
    expect(documentService.getState()).toMatchObject({ filePath: 'original.mold', documentName: 'original.mold', dirty: true })
  })

  it('SMILES 导出提示会丢失二维坐标', async () => {
    const { confirmService } = await import('../../packages/core/src/services/confirmService')
    desktopApi.saveFileDialog.mockImplementation(async () => saveSelectionByFormat('copy.smi', 'SMILES'))

    await expect(documentService.export('smiles')).resolves.toBe(true)

    expect(confirmService.request).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('二维坐标与版面') }))
    expect(desktopApi.writeFile).toHaveBeenCalledWith('copy.smi', 'CCO')
  })

  it.each([
    ['导出 MOL V3000', () => documentService.export('mol-v3000')],
    ['另存为 MOL V3000', () => documentService.saveAs()],
  ])('%s 选回当前绑定的文件时拒绝且不写入', async (_label, copyToSource) => {
    const { documentStore } = await import('../../packages/core/src/services/document/documentStore')
    desktopApi.openFileDialog.mockResolvedValue({ path: 'source.mol', content: 'V2000' })
    await expect(documentService.openDocument()).resolves.toBe(true)
    documentService.markDirty()
    desktopApi.saveFileDialog.mockImplementation(async () => saveSelectionByFormat('source.mol', 'MOL V3000'))
    const boundRef = documentStore.documentRef

    await expect(copyToSource()).resolves.toBe(false)

    expect(errors.join('\n')).toContain('请选择新的副本文件名')
    expect(desktopApi.writeFile).not.toHaveBeenCalled()
    expect(desktopApi.writeBinaryFile).not.toHaveBeenCalled()
    expect(documentStore.documentRef).toBe(boundRef)
    expect(documentService.getState()).toMatchObject({ filePath: 'source.mol', documentName: 'source.mol', dirty: true })
  })

  it('有损写回时改选其他文件被拒绝且不写入', async () => {
    const { documentStore } = await import('../../packages/core/src/services/document/documentStore')
    const { confirmService } = await import('../../packages/core/src/services/confirmService')
    const choose = vi.spyOn(confirmService, 'choose').mockResolvedValueOnce('write')
    desktopApi.openFileDialog.mockResolvedValue({ path: 'source.mol', content: 'V2000' })
    await expect(documentService.openDocument()).resolves.toBe(true)
    documentStore.bracketObjects = [bracket]
    documentService.markDirty()
    desktopApi.isWriteAuthorized.mockResolvedValue(false)
    desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection('other.mol', 0))
    const boundRef = documentStore.documentRef

    await expect(documentService.save()).resolves.toBe(false)

    expect(choose).toHaveBeenCalledWith(expect.objectContaining({
      message: expect.stringContaining('括号'),
      options: expect.arrayContaining([
        expect.objectContaining({ id: 'mold', primary: true }),
        expect.objectContaining({ id: 'write' }),
        expect.objectContaining({ id: 'cancel' }),
      ]),
    }))
    expect(errors.join('\n')).toContain('请选择当前文档对应的原文件写回')
    expect(desktopApi.writeFile).not.toHaveBeenCalled()
    expect(desktopApi.writeBinaryFile).not.toHaveBeenCalled()
    expect(documentStore.documentRef).toBe(boundRef)
    expect(documentService.getState()).toMatchObject({ filePath: 'source.mol', documentName: 'source.mol', dirty: true })
  })
})

describe('documentService OLE 后端', () => {
  const sessionId = '{58b895e3-f149-4590-bf7d-71d01be9de31}'

  it('准备嵌入对象的矢量图时发生变化会中止旧快照提交', async () => {
    const preview = deferred<string>()
    mocks.editor.captureCanvasSvg.mockReturnValue(preview.promise)
    documentService.setOleSession(sessionId)
    documentService.markDirty()
    const saving = documentService.saveAllAndClose()
    await vi.waitFor(() => expect(mocks.editor.captureCanvasSvg).toHaveBeenCalledOnce())
    documentService.markDirty()
    preview.resolve('svg-content')
    await expect(saving).resolves.toBe(false)
    expect(errors.some((item) => item.includes('准备保存时编辑会话或图稿已发生变化'))).toBe(true)
    expect(desktopApi.commitOleSession).not.toHaveBeenCalled()
    expect(documentService.getState().dirty).toBe(true)
  })

  it('提交期间继续编辑会保留未保存状态', async () => {
    const commit = deferred<void>()
    desktopApi.commitOleSession.mockReturnValue(commit.promise)
    documentService.setOleSession(sessionId)
    documentService.markDirty()

    const saving = documentService.saveAllAndClose()
    await vi.waitFor(() => expect(desktopApi.commitOleSession).toHaveBeenCalledOnce())
    documentService.markDirty()
    commit.resolve()

    await expect(saving).resolves.toBe(false)
    expect(documentService.getState().dirty).toBe(true)
    expect(desktopApi.setDirty).toHaveBeenLastCalledWith(true)
  })

  it('另存为本地 .mold 后关闭 OLE 会话并切换到本地保存', async () => {
    documentService.setOleSession(sessionId)
    documentService.markDirty()
    desktopApi.saveFileDialog.mockImplementation(async () => saveSelectionByFormat('local-copy.mold', '分子设计文档'))

    await expect(documentService.saveAs()).resolves.toBe(true)
    expect(desktopApi.closeOleSession).toHaveBeenCalledWith(sessionId)
    expect(documentService.getState()).toMatchObject({
      filePath: 'local-copy.mold',
      documentName: 'local-copy.mold',
      dirty: false,
    })

    await expect(documentService.save()).resolves.toBe(true)
    expect(desktopApi.commitOleSession).not.toHaveBeenCalled()
    expect(desktopApi.writeBinaryFile).toHaveBeenCalledTimes(2)
    expect(desktopApi.writeBinaryFile).toHaveBeenNthCalledWith(2, 'local-copy.mold', expect.any(String))
  })

  it('另存为 MOL 只写副本，OLE 会话仍打开且保留未保存状态', async () => {
    const { documentStore } = await import('../../packages/core/src/services/document/documentStore')
    documentService.setOleSession(sessionId)
    documentService.markDirty()
    const before = documentService.getState()
    const { documentRef, documentFormat } = documentStore
    desktopApi.saveFileDialog.mockImplementation(async () => saveSelectionByFormat('local-copy.mol', 'MOL V3000'))

    await expect(documentService.saveAs()).resolves.toBe(true)

    expect(desktopApi.writeFile).toHaveBeenCalledWith('local-copy.mol', 'v3000-content')
    expect(desktopApi.closeOleSession).not.toHaveBeenCalled()
    expect(desktopApi.commitOleSession).not.toHaveBeenCalled()
    expect(documentStore).toMatchObject({ documentRef, documentFormat, oleSessionId: sessionId })
    expect(documentService.getState()).toMatchObject({ filePath: before.filePath, documentName: before.documentName, dirty: true })
  })

  it('打开本地文档时新建标签并保留原 OLE 会话', async () => {
    const { documentStore } = await import('../../packages/core/src/services/document/documentStore')
    const originalTabId = documentStore.activeTabId
    const bind = () => { documentStore.boundEditorTabId = documentStore.activeTabId }
    documentStore.listeners.add(bind)
    documentService.setOleSession(sessionId)
    desktopApi.openFileDialog.mockResolvedValue({ path: 'local.mold', content: 'source' })

    try {
      await expect(documentService.openDocument()).resolves.toBe(true)
      expect(documentStore.tabOrder).toHaveLength(2)
      expect(documentStore.activeTabId).not.toBe(originalTabId)
      expect(desktopApi.closeOleSession).not.toHaveBeenCalled()
      expect(documentService.getState().filePath).toBe('local.mold')
      expect(documentStore.snapshots.get(originalTabId)).toMatchObject({ oleSessionId: sessionId })
    } finally {
      documentStore.listeners.delete(bind)
    }
  })

  it('OLE 提交失败保留脏状态和本地另存能力', async () => {
    documentService.setOleSession(sessionId)
    documentService.markDirty()
    desktopApi.commitOleSession.mockRejectedValue(new Error('Office 对象已关闭'))

    await expect(documentService.saveAllAndClose()).resolves.toBe(false)
    expect(errors.some((item) => item.includes('Office 对象已关闭'))).toBe(true)
    expect(documentService.getState()).toMatchObject({ filePath: null, dirty: true })

    desktopApi.saveFileDialog.mockImplementation(async () => saveSelectionByFormat('rescued.mold', '分子设计文档'))
    await expect(documentService.saveAs()).resolves.toBe(true)
    expect(documentService.getState().filePath).toBe('rescued.mold')
    expect(desktopApi.closeOleSession).toHaveBeenCalledWith(sessionId)
  })
})


describe('documentService MOLD 容器生命周期', () => {
  it('保存时 styling.json 使用快照里的对齐数据', async () => {
    const { documentStore } = await import('../../packages/core/src/services/document/documentStore')
    const { moldBase64ToBytes, parseMoldContainer } = await import('../../packages/core/src/services/document/mold/moldContainer')
    documentStore.colorOverrides = { mol: 'mol0', atoms: { 0: '#0000FF' }, bonds: {} }
    mocks.editor.getCanvasSnapshot.mockResolvedValueOnce({
      scope: 'document',
      ket: sampleKet,
      presentation: { overrides: { mol: 'mol0', atoms: { 1: '#FF0000' }, bonds: {}, bondWidths: {} }, highlights: [], brackets: [] },
      dropped: 0,
    })
    desktopApi.saveFileDialog.mockResolvedValue(saveSelection('aligned.mold', 0))

    await expect(documentService.save()).resolves.toBe(true)

    const base64 = desktopApi.writeBinaryFile.mock.calls[0][1] as string
    const parsed = parseMoldContainer(moldBase64ToBytes(base64))
    expect(parsed.ket).toBe(sampleKet)
    expect(parsed.styling?.atoms).toEqual({ 1: '#FF0000' })
  })

  function setCanvas(atoms: number, reaction = false) {
    const ket = atoms > 0 ? JSON.parse(sampleKet) : { root: { nodes: [] } }
    if (reaction) ket.root.nodes.push({
      type: 'arrow', data: { mode: 'open-angle', pos: [{ x: 10, y: 0, z: 0 }, { x: 13, y: 0, z: 0 }] },
    })
    mocks.editor.getKet.mockResolvedValue(JSON.stringify(ket))
    mocks.editor.containsReaction.mockReturnValue(reaction)
    mocks.editor.get.mockReturnValue({
      editor: { struct: () => ({ atoms: { size: atoms } }) },
      generateImage: mocks.generateImage,
      containsReaction: mocks.editor.containsReaction,
    })
  }

  async function lastSavedContainer() {
    const { moldBase64ToBytes, parseMoldContainer } = await import('../../packages/core/src/services/document/mold/moldContainer')
    const call = desktopApi.writeBinaryFile.mock.calls.at(-1)
    if (!call) throw new Error('尚未写入 MOLD 容器')
    return parseMoldContainer(moldBase64ToBytes(call[1] as string))
  }

  beforeEach(() => {
    desktopApi.saveFileDialog.mockResolvedValue(saveSelection('document.mold', 0))
  })

  async function openPluginFile(bytes = sampleMold()) {
    const { moldBytesToBase64 } = await import('../../packages/core/src/services/document/mold/moldContainer')
    desktopApi.openFileDialog.mockResolvedValue({ path: 'source.mold', encoding: 'base64', content: moldBytesToBase64(bytes) })
    mocks.editor.getKet.mockResolvedValue(sampleKet)
    expect(await documentService.openDocument()).toBe(true)
  }

  it('无插件打开、保存与另存恢复完整记录，显式二维副本独立且可取消', async () => {
    await openPluginFile()
    expect(await documentService.save()).toBe(true)
    expect((await lastSavedContainer()).pluginData).toEqual([binaryPlugin, conformers()])
    expect(await documentService.saveAs()).toBe(true)
    expect((await lastSavedContainer()).pluginData).toEqual([binaryPlugin, conformers()])
    expect(documentService.getState().filePath).toBe('document.mold')
    const { confirmService } = await import('../../packages/core/src/services/confirmService')
    vi.mocked(confirmService.request).mockResolvedValueOnce(false)
    expect(await documentService.exportPlainMold()).toBe(false)
    expect(desktopApi.writeBinaryFile).toHaveBeenCalledTimes(2)
    desktopApi.saveFileDialog.mockResolvedValue(saveSelection('plain.mold', 0))
    expect(await documentService.exportPlainMold()).toBe(true)
    expect(confirmService.request).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining(coordinates) }))
    expect((await lastSavedContainer()).manifest.formatVersion).toBe(2)
    expect(documentService.getState().filePath).toBe('document.mold')
    expect(documentService.hasPluginData()).toBe(true)
    expect(await documentService.removePluginData()).toBe(true)
    expect(documentService.hasPluginData()).toBe(false)
    expect(documentService.undo()).toBe(true)
    expect(documentService.hasPluginData()).toBe(true)
    expect(documentService.redo()).toBe(true)
    expect(await documentService.createDocumentTab()).toBeTruthy()
    expect(documentService.hasPluginData()).toBe(false)
  })

  it.each([false, true])('仅正常稿还原绑定分子的坐标精度，恢复副本=%s', async recovery => {
    const molecule = JSON.parse(sampleKet)
    molecule.mol0.atoms[0].location[0] = 32.000001
    const original = JSON.stringify(molecule)
    molecule.mol0.atoms[0].location[0] = Math.fround(32.000001)
    const rounded = JSON.stringify(molecule)
    const files = unzipSync(sampleMold(original))
    // Damage only the unrelated notes. The conformer binding must survive parsing.
    if (recovery) files[binaryPlugin.descriptor.members[0]][0] ^= 1
    const bytes = zipSync(files)
    const { parseMoldContainer } = await import('../../packages/core/src/services/document/mold/moldContainer')
    const parsed = parseMoldContainer(bytes)
    expect(parsed.recoveryCopy).toBe(recovery)
    expect(parsed.pluginData).toContainEqual(conformers(original))
    mocks.editor.convertDocument.mockResolvedValueOnce(rounded)
    await openPluginFile(bytes)
    expect(mocks.editor.setMolecule.mock.calls.at(-1)?.[0]).toBe(recovery ? rounded : original)
  })

  it('插件损坏时普通保存改用恢复副本，禁止重选原件', async () => {
    const files = unzipSync(sampleMold())
    files[coordinates][0] ^= 1
    await openPluginFile(zipSync(files))
    expect(documentService.getState()).toMatchObject({ filePath: null, documentName: 'source-恢复副本.mold' })
    expect(errors.join()).toContain(conformers().descriptor.id)
    desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection('SOURCE.mold', 0)).mockResolvedValueOnce(null)
    expect(await documentService.save()).toBe(false)
    expect(await documentService.save()).toBe(false)
    expect(desktopApi.writeBinaryFile).not.toHaveBeenCalled()
    expect(await documentService.save()).toBe(true)
    expect((await lastSavedContainer()).pluginData).toEqual([binaryPlugin])
  })

  it('宿主只授予本插件同版本的副本，过期或越权提交均不生效', async () => {
    await openPluginFile()
    const { openPluginDocumentAccess } = await import('../../packages/core/src/services/document/pluginDocumentAccess')
    const owner = binaryPlugin.descriptor.id
    const access = openPluginDocumentAccess(owner, 99)
    expect(() => access.write(conformers())).toThrow('归属或版本')
    expect(() => openPluginDocumentAccess(owner, 1).write(binaryPlugin)).toThrow('归属或版本')
    const group = access.read()!
    group.files[group.descriptor.members[0]][0] = 9
    expect(access.read()).toEqual(binaryPlugin)
    access.write(group)
    expect(() => access.write(group)).toThrow('文档已改变')
    expect(await documentService.save()).toBe(true)
    expect((await lastSavedContainer()).pluginData).toEqual([group, conformers()])
    const old = openPluginDocumentAccess(owner, 99)
    expect(await documentService.createDocumentTab()).toBeTruthy()
    expect(() => old.write(group)).toThrow('文档已改变')
  })

  it('给已有 MOL 加入插件数据后，常规保存要求原生目标，取消时保留修改', async () => {
    desktopApi.openFileDialog.mockResolvedValue({ path: 'legacy.mol', content: 'mol data' })
    expect(await documentService.openDocument()).toBe(true)
    const { openPluginDocumentAccess } = await import('../../packages/core/src/services/document/pluginDocumentAccess')
    openPluginDocumentAccess(binaryPlugin.descriptor.id, 99).write(binaryPlugin)
    desktopApi.saveFileDialog.mockResolvedValueOnce(null)
    expect(await documentService.save()).toBe(false)
    expect(documentService.getState().dirty).toBe(true)
    expect(await documentService.save()).toBe(true)
    expect(desktopApi.writeFile).not.toHaveBeenCalled()
    expect((await lastSavedContainer()).pluginData).toEqual([binaryPlugin])
  })

  it('整文档 OLE 的打开和提交保留扩展，局部复制不会带出整篇记录', async () => {
    const { decodeOleContainer, encodeOleContainer } = await import('../../packages/core/src/services/office/oleContainer')
    const { moldBase64ToBytes, moldBytesToBase64, parseMoldContainer } = await import('../../packages/core/src/services/document/mold/moldContainer')
    const { oleDocumentService } = await import('../../packages/core/src/services/office/oleDocumentService')
    const original = sampleMold()
    desktopApi.openOleSession.mockResolvedValue(encodeOleContainer(moldBytesToBase64(original)))
    mocks.editor.getKet.mockResolvedValue(sampleKet)
    await oleDocumentService.open('office-a')
    documentService.markDirty()
    expect(await documentService.saveAllAndClose()).toBe(true)
    const commit = desktopApi.commitOleSession.mock.calls[0][0]
    const saved = parseMoldContainer(moldBase64ToBytes(decodeOleContainer(commit.ket)!))
    expect(saved.manifest.document.id).toBe(parseMoldContainer(original).manifest.document.id)
    expect(saved.pluginData).toEqual([binaryPlugin, conformers()])
    const selection = await documentService.createOleDocumentContainer('<svg/>', sampleKet, { brackets: [] })
    expect(parseMoldContainer(moldBase64ToBytes(decodeOleContainer(selection)!)).pluginData).toEqual([])
    const files = unzipSync(original)
    delete files[coordinates]
    desktopApi.openOleSession.mockResolvedValue(encodeOleContainer(moldBytesToBase64(zipSync(files))))
    await oleDocumentService.open('office-b')
    expect(await documentService.save()).toBe(true)
    expect(desktopApi.commitOleSession).toHaveBeenCalledTimes(1)
    expect((await lastSavedContainer()).pluginData).toEqual([binaryPlugin])
  })

  it('零原子时省略通用载荷且不警告', async () => {
    setCanvas(0)
    await expect(documentService.save()).resolves.toBe(true)
    const saved = await lastSavedContainer()
    expect(saved.manifest.payload).toBeUndefined()
    expect(mocks.editor.getMolfile).not.toHaveBeenCalled()
    expect(mocks.editor.getRxn).not.toHaveBeenCalled()
    expect(errors).toEqual([])
  })

  it('有反应时生成 RXN V3000，包括组分全在箭头一侧的合法反应', async () => {
    setCanvas(6, true)
    await expect(documentService.save()).resolves.toBe(true)
    expect(mocks.editor.getRxnFromKet).toHaveBeenCalledWith(expect.any(String), 'v3000')
    expect((await lastSavedContainer()).manifest.payload).toMatchObject({
      file: 'reaction.rxn',
      format: 'rxn-v3000',
      omitted: [],
    })
  })

  it('RXN 失败时仅在派生副本中剥离反应节点并生成 MOL', async () => {
    setCanvas(6, true)
    const ket = JSON.stringify({
      root: {
        nodes: [
          { type: 'molecule', atoms: [{ label: 'C' }] },
          { type: 'arrow' },
          { type: 'plus' },
          { type: 'text', content: '保留在权威画布' },
        ],
      },
    })
    mocks.editor.getKet.mockResolvedValue(ket)
    mocks.editor.getRxn.mockRejectedValue(new Error('RXN export failed'))
    mocks.editor.getUnsupportedCanvasObjects.mockReturnValue({
      texts: 1,
      simpleObjects: 0,
      images: 0,
      multitailArrows: 0,
    })

    await expect(documentService.save()).resolves.toBe(true)
    const degradedKet = mocks.editor.getMolfileFromKet.mock.calls[0][0] as string
    expect(JSON.parse(degradedKet).root.nodes).toEqual([
      { type: 'molecule', atoms: [{ label: 'C' }] },
      { type: 'text', content: '保留在权威画布' },
    ])
    expect(mocks.editor.getKet).toHaveBeenCalledOnce()
    expect((await lastSavedContainer()).manifest.payload).toMatchObject({
      file: 'structure.mol',
      omitted: ['texts', 'arrows'],
    })
    expect(errors).toEqual([])
  })

  it('反应载荷和降级 MOL 均失败时仍保存权威画布并提示', async () => {
    setCanvas(6, true)
    mocks.editor.getRxn.mockRejectedValue(new Error('RXN export failed'))
    mocks.editor.getMolfileFromKet.mockRejectedValue(new Error('MOL export failed'))

    await expect(documentService.save()).resolves.toBe(true)
    expect((await lastSavedContainer()).manifest.payload).toBeUndefined()
    expect(errors).toContain('本次保存未生成通用载荷（第三方软件将无法直接读取本文件结构）')
  })

  it('文档 ID 和创建时间跨保存保持不变，修改时间每次更新', async () => {
    vi.useFakeTimers()
    vi.setSystemTime('2026-11-01T12:00:00.000Z')
    await expect(documentService.save()).resolves.toBe(true)
    const first = await lastSavedContainer()

    vi.setSystemTime('2026-11-03T08:30:00.000Z')
    await expect(documentService.save()).resolves.toBe(true)
    const second = await lastSavedContainer()
    expect(second.manifest.document.id).toBe(first.manifest.document.id)
    expect(second.manifest.document.created).toBe(first.manifest.document.created)
    expect(second.manifest.document.modified).toBe('2026-11-03T08:30:00.000Z')
    expect(second.manifest.document.modified).not.toBe(first.manifest.document.modified)
  })

  it('打开容器继承身份并显示非阻断警告', async () => {
    const { buildMoldContainer, moldBytesToBase64 } = await import('../../packages/core/src/services/document/mold/moldContainer')
    const bytes = buildMoldContainer({
      ket: JSON.stringify({ root: { nodes: [] } }),
      svg: '<svg/>',
      meta: {
        documentId: '9f2c7a1e-3b4d-4e5f-8a9b-1c2d3e4f5a6b',
        created: '2026-11-01T12:00:00.000Z',
        appVersion: '0.8.2',
        ketcherVersion: '3.18.0',
        omitted: [],
      },
    })
    desktopApi.openFileDialog.mockResolvedValue({
      path: 'opened.mold',
      content: moldBytesToBase64(bytes),
      encoding: 'base64',
    })
    await expect(documentService.openDocument()).resolves.toBe(true)
    desktopApi.saveFileDialog.mockResolvedValue(saveSelection('opened.mold', 0))
    await expect(documentService.save()).resolves.toBe(true)
    expect((await lastSavedContainer()).manifest.document).toMatchObject({
      id: '9f2c7a1e-3b4d-4e5f-8a9b-1c2d3e4f5a6b',
      created: '2026-11-01T12:00:00.000Z',
    })
  })

  it('通过路径读取历史纯 KET，再保存为保留原结构的 v2 容器', async () => {
    const { moldBytesToBase64 } = await import('../../packages/core/src/services/document/mold/moldContainer')
    const legacy = await readFile('tests/fixtures/legacy-ket.mold')
    const ket = strFromU8(legacy)
    desktopApi.readBinaryFile.mockResolvedValue(moldBytesToBase64(legacy))
    mocks.editor.getKet.mockResolvedValue(ket)

    await expect(documentService.openDocumentPath('legacy.mold')).resolves.toBe(true)
    expect(mocks.editor.convertDocument).toHaveBeenCalledWith(ket)
    await expect(documentService.save()).resolves.toBe(true)
    const saved = await lastSavedContainer()
    expect(saved.manifest.formatVersion).toBe(2)
    expect(JSON.parse(saved.ket)).toEqual(JSON.parse(ket))
    expect(errors).toEqual([])
  })

  it('打开旧 v1 容器后保存为保留原结构的 v2 容器', async () => {
    const { moldBytesToBase64 } = await import('../../packages/core/src/services/document/mold/moldContainer')
    const files = unzipSync(sampleMold(sampleKet, []))
    const manifest = JSON.parse(strFromU8(files['manifest.json']))
    manifest.formatVersion = 1
    delete manifest.extensions.plugins
    files['manifest.json'] = strToU8(JSON.stringify(manifest))
    desktopApi.readBinaryFile.mockResolvedValue(moldBytesToBase64(zipSync(files)))
    mocks.editor.getKet.mockResolvedValue(sampleKet)

    await expect(documentService.openDocumentPath('legacy-v1.mold')).resolves.toBe(true)
    expect(mocks.editor.convertDocument).toHaveBeenCalledWith(sampleKet)
    await expect(documentService.save()).resolves.toBe(true)
    const saved = await lastSavedContainer()
    expect(saved.manifest.formatVersion).toBe(2)
    expect(JSON.parse(saved.ket)).toEqual(JSON.parse(sampleKet))
    expect(errors).toEqual([])
  })

  it('saveAllAndClose 在另一个命令执行中调用时，等该命令结束后再执行，并依次保存所有有修改的标签', async () => {
    const { documentStore } = await import('../../packages/core/src/services/document/documentStore')
    const fakeKetcher = {
      editor: {
        struct: () => ({ atoms: { size: 1 }, bonds: { keys: () => [] }, isBlank: () => false }),
        subscribe: vi.fn(() => 'sub'),
        unsubscribe: vi.fn(),
        clearHistory: vi.fn(),
      },
    } as never
    const container = {} as HTMLElement
    documentService.registerEditor('tab-1', fakeKetcher, container)
    documentService.markDirty()

    const tab2 = await documentService.createDocumentTab()
    expect(tab2).toBeTruthy()
    documentService.registerEditor(tab2!, fakeKetcher, container)
    documentService.markDirty()

    const firstWrite = deferred<void>()
    let writeCount = 0
    desktopApi.writeBinaryFile.mockImplementation(() => {
      writeCount += 1
      if (writeCount === 1) return firstWrite.promise
      return Promise.resolve()
    })
    desktopApi.saveFileDialog
      .mockResolvedValueOnce(saveSelection('tab2-first.mold', 0))
      .mockResolvedValueOnce(saveSelection('tab1.mold', 0))

    const ongoingSave = documentService.save()
    await vi.waitFor(() => expect(documentStore.busy).toBe(true))

    const closing = documentService.saveAllAndClose()
    firstWrite.resolve()

    await expect(ongoingSave).resolves.toBe(true)
    await expect(closing).resolves.toBe(true)
    expect(desktopApi.writeBinaryFile).toHaveBeenCalledTimes(2)
    expect(desktopApi.writeBinaryFile.mock.calls.map((call) => call[0])).toEqual(['tab2-first.mold', 'tab1.mold'])
    expect(documentService.getState().dirty).toBe(false)
    expect(documentService.getState().tabs.every((tab) => !tab.dirty)).toBe(true)
  })
})

describe('同窗口文件占用保护', () => {
  let unbindEditor: (() => void) | undefined

  async function openNativePair(second: { path: string; content: string; encoding?: 'base64' } = { path: 'B.mold', content: '' }, firstPath = 'A.mold') {
    const { documentStore } = await import('../../packages/core/src/services/document/documentStore')
    const { moldBytesToBase64 } = await import('../../packages/core/src/services/document/mold/moldContainer')
    const bind = () => {
      if (documentStore.tabOrder.includes(documentStore.activeTabId)) documentStore.boundEditorTabId = documentStore.activeTabId
    }
    documentStore.listeners.add(bind)
    unbindEditor = () => documentStore.listeners.delete(bind)
    const content = moldBytesToBase64(sampleMold())
    desktopApi.openFileDialog.mockResolvedValueOnce({ path: firstPath, content, encoding: 'base64' })
    await expect(documentService.openDocument()).resolves.toBe(true)
    const tabA = documentStore.activeTabId
    documentStore.editorSessions.mount(tabA, { ketcher: {} as never, container: {} as never })
    documentStore.boundEditorTabId = tabA
    documentService.markDirty()

    desktopApi.openFileDialog.mockResolvedValueOnce(second.content ? second : { path: 'B.mold', content, encoding: 'base64' })
    await expect(documentService.openDocument()).resolves.toBe(true)
    const tabB = documentStore.activeTabId
    expect(tabB).not.toBe(tabA)
    documentStore.editorSessions.mount(tabB, { ketcher: {} as never, container: {} as never })
    documentStore.boundEditorTabId = tabB
    documentService.markDirty()

    await expect(documentService.activateDocument(tabA)).resolves.toBe(true)
    return { documentStore, tabA, tabB }
  }

  afterEach(() => {
    unbindEditor?.()
    unbindEditor = undefined
  })

  it('另存撞到 B 后切页补存 A，放弃 A 不复活旧重试且不删 B', async () => {
    const { documentStore, tabA, tabB } = await openNativePair()
    const { createMemoryDraftStore, setActiveAutosave, startAutosave } =
      await import('../../packages/core/src/services/document/autosave')
    vi.stubGlobal('window', Object.assign(new EventTarget(), { desktopApi, confirm: confirmDialog }))
    vi.stubGlobal('document', Object.assign(new EventTarget(), { title: '' }))
    vi.useFakeTimers()
    const drafts = createMemoryDraftStore()
    const scheduler = startAutosave({ store: drafts })
    setActiveAutosave(scheduler)
    try {
      const idA = documentStore.draftId
      const idB = documentStore.snapshots.get(tabB)!.draftId
      const ketA = await mocks.editor.getKet()
      await scheduler.flush()
      const [prior] = await drafts.list()
      documentService.markDirty()
      const revision = documentStore.revision
      expect(revision).toBeGreaterThan(prior.revision)
      desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection('B.mold', 0))
      await expect(documentService.saveAs()).resolves.toBe(false)
      expect(desktopApi.writeBinaryFile).not.toHaveBeenCalled()
      expect(await drafts.list()).toEqual([prior])
      const put = vi.spyOn(drafts, 'put').mockRejectedValueOnce(new Error('A draft failed'))
      await expect(documentService.activateDocument(tabB)).resolves.toBe(true)
      expect(put.mock.calls[0][0]).toMatchObject({ draftId: idA, revision, ket: ketA })
      expect(await drafts.list()).toEqual([prior])
      const ketB = JSON.stringify({ root: { nodes: [] }, tag: 'B' })
      mocks.editor.getKet.mockResolvedValue(ketB)
      await scheduler.flush()
      const draftB = (await drafts.list()).find(draft => draft.draftId === idB)
      expect(draftB).toMatchObject({ ket: ketB })
      await vi.advanceTimersByTimeAsync(1000)
      expect(await drafts.list()).toEqual([expect.objectContaining({ draftId: idA, revision, ket: ketA }), draftB])
      await expect(documentService.activateDocument(tabA)).resolves.toBe(true)
      // 切离 B 按规则再写一次。时间必须等于切换时的假钟，之后放弃 A 不得再动 B。
      const savedB = { ...draftB, savedAt: new Date().toISOString() }
      expect(await drafts.list()).toContainEqual(savedB)
      mocks.editor.getKet.mockResolvedValue(ketA)
      documentService.markDirty()
      put.mockRejectedValueOnce(new Error('A next draft failed'))
      await expect(scheduler.flush()).rejects.toThrow('A next draft failed')
      mocks.requestUnsaved.mockResolvedValueOnce('discard')
      await expect(documentService.closeActiveDocument()).resolves.toBe(true)
      expect(documentStore.activeTabId).toBe(tabB)
      await vi.advanceTimersByTimeAsync(2000)
      expect(await drafts.list()).toEqual([savedB])
      expect(desktopApi.writeBinaryFile).not.toHaveBeenCalled()
    } finally {
      scheduler.stop()
      setActiveAutosave(null)
    }
  })

  it.each([
    { choice: 'discard', other: false, expected: false },
    { choice: 'discard', other: true, expected: true },
    { choice: 'cancel', other: false, expected: true },
  ])('关闭活动稿 $choice，另有脏稿 $other 时同步窗口未保存状态', async ({ choice, other, expected }) => {
    if (other) await openNativePair()
    else documentService.markDirty()
    mocks.requestUnsaved.mockResolvedValueOnce(choice)
    await expect(documentService.closeActiveDocument()).resolves.toBe(choice === 'discard')
    expect(documentService.getState().tabs.some(tab => tab.dirty)).toBe(expected)
    expect(desktopApi.setDirty).toHaveBeenLastCalledWith(expected)
  })

  it('关闭 A 的确认期间，同轮切 B 不得把放弃应用到 B', async () => {
    const { documentStore, tabA, tabB } = await openNativePair()
    const choice = deferred<string>()
    mocks.requestUnsaved.mockReturnValueOnce(choice.promise)
    const closing = documentService.closeActiveDocument()
    const switching = documentService.activateDocument(tabB)
    await vi.waitFor(() => expect(mocks.requestUnsaved).toHaveBeenCalledOnce())
    choice.resolve('discard')
    await Promise.all([closing, switching])
    expect(documentStore.tabOrder).toContain(tabB)
    expect(documentStore.tabOrder).not.toContain(tabA)
    expect(documentStore).toMatchObject({ activeTabId: tabB, filePath: 'B.mold', dirty: true })
  })

  it('切页草稿尚未完成时导出等待，写盘期间不能提前解除忙状态', async () => {
    const { documentStore, tabB } = await openNativePair()
    const autosave = await import('../../packages/core/src/services/document/autosave')
    const { exportCanvasSvg } = await import('../../packages/core/src/services/export/exportService')
    const flush = deferred<void>()
    const write = deferred<void>()
    const stub = { flush: vi.fn(() => flush.promise) }
    const active = vi.spyOn(autosave, 'getActiveAutosave').mockReturnValue(stub as unknown as ReturnType<typeof autosave.getActiveAutosave>)
    desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection('isolated.svg', 0))
    desktopApi.writeFile.mockReturnValueOnce(write.promise)
    try {
      const switching = documentService.activateDocument(tabB)
      await vi.waitFor(() => expect(stub.flush).toHaveBeenCalledWith('tab-switch'))
      const exporting = exportCanvasSvg()
      await new Promise<void>(resolve => setImmediate(resolve))
      const writesBeforeSwitch = desktopApi.writeFile.mock.calls.length
      flush.resolve()
      await expect(switching).resolves.toBe(true)
      await vi.waitFor(() => expect(desktopApi.writeFile).toHaveBeenCalledOnce())
      const busyDuringWrite = documentStore.busy
      write.resolve()
      await expect(exporting).resolves.toBe(true)
      expect(writesBeforeSwitch).toBe(0)
      expect(busyDuringWrite).toBe(true)
      expect(documentStore.busy).toBe(false)
    } finally {
      flush.resolve()
      write.resolve()
      active.mockRestore()
    }
  })

  it('导出前编辑器绑定错位，随后挂好也不能读到前一页结构', async () => {
    const { documentStore, tabA, tabB } = await openNativePair()
    const { exportCanvasSvg } = await import('../../packages/core/src/services/export/exportService')
    documentStore.boundEditorTabId = tabB
    desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection('unbound.svg', 0))
    const exporting = exportCanvasSvg()
    documentStore.boundEditorTabId = tabA
    await expect(exporting).rejects.toThrow(/绑定/)
    expect(mocks.editor.getCanvasSnapshot).not.toHaveBeenCalled()
    expect(desktopApi.writeFile).not.toHaveBeenCalled()
  })

  it('取快照期间同标签更换编辑器，历史和修订相同仍拒绝混写', async () => {
    const { documentStore, tabA } = await openNativePair()
    const { exportCanvasSvg } = await import('../../packages/core/src/services/export/exportService')
    const snapshot = deferred<ReturnType<typeof snapshotOf>>()
    mocks.editor.getCanvasSnapshot.mockReturnValueOnce(snapshot.promise)
    desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection('replaced.svg', 0))
    const exporting = exportCanvasSvg()
    documentStore.editorSessions.dispose(tabA)
    documentStore.editorSessions.mount(tabA, { ketcher: {} as never, container: {} as never })
    snapshot.resolve(snapshotOf(sampleKet))
    await expect(exporting).rejects.toThrow(/发起图稿|编辑器/)
    expect(mocks.editor.captureCanvasSvg).not.toHaveBeenCalled()
    expect(desktopApi.writeFile).not.toHaveBeenCalled()
  })

  it('核磁结果已生成，在 B 活动时选空闲路径，关闭 B 不应丢失原谱图', async () => {
    const { documentStore, tabA, tabB } = await openNativePair()
    const { exportNmrSvg } = await import('../fixtures/nmrImages')
    const spectrum = nmrPrediction()
    await expect(documentService.activateDocument(tabB)).resolves.toBe(true)
    const path = deferred<ReturnType<typeof saveSelection>>()
    desktopApi.saveFileDialog.mockReturnValueOnce(path.promise)
    const exporting = exportNmrSvg(spectrum)
    await expect(documentService.closeDocument(tabB)).resolves.toBe(true)
    path.resolve(saveSelection('A-spectrum.svg', 0))
    await expect(exporting).resolves.toBe(true)
    expect(desktopApi.writeFile).toHaveBeenCalledExactlyOnceWith('A-spectrum.svg', expect.stringContaining('7.36'))
    expect(documentStore).toMatchObject({ activeTabId: tabA, filePath: 'A.mold', dirty: true })
  })

  it('导出原生稿重新授权撞到 B 时只提示一次，明确指出占用目标', async () => {
    await openNativePair()
    desktopApi.isWriteAuthorized.mockResolvedValueOnce(false)
    desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection('B.mold', 0))
    await expect(documentService.export('mold')).resolves.toBe(false)
    expect(desktopApi.writeBinaryFile).not.toHaveBeenCalled()
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('B.mold')
    expect(errors[0]).toContain('另一个标签')
  })

  it.each(['图片冲突', '核磁写失败'])('两份稿均已保存，%s 不让壳误报待保存', async kind => {
    await openNativePair()
    await expect(documentService.saveAllAndClose()).resolves.toBe(true)
    expect(desktopApi.setDirty).toHaveBeenLastCalledWith(false)
    desktopApi.setDirty.mockClear()
    if (kind === '图片冲突') {
      const { exportCanvasSvg } = await import('../../packages/core/src/services/export/exportService')
      desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection('A.mold', 0))
      await expect(exportCanvasSvg()).resolves.toBe(false)
      expect(desktopApi.writeFile).not.toHaveBeenCalled()
    } else {
      const { exportNmrSvg } = await import('../fixtures/nmrImages')
      desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection('spectrum.svg', 0))
      desktopApi.writeFile.mockRejectedValueOnce(new Error('disk full'))
      await expect(exportNmrSvg(nmrPrediction())).resolves.toBe(false)
      expect(desktopApi.writeFile).toHaveBeenCalledOnce()
    }
    expect(errors).toHaveLength(1)
    expect(documentService.getState().tabs.every(tab => !tab.dirty)).toBe(true)
    expect(desktopApi.setDirty).not.toHaveBeenCalledWith(true)
  })

  it.each([
    { action: '另存为', dirtyB: false },
    { action: '重新授权', dirtyB: false },
    { action: '另存为', dirtyB: true },
    { action: '重新授权', dirtyB: true },
  ])('A 已保存，$action 选中 B 后按窗口实际修改状态提示（B 待保存=$dirtyB）', async ({ action, dirtyB }) => {
    const { documentStore, tabA, tabB } = await openNativePair()
    await expect(documentService.save()).resolves.toBe(true)
    await expect(documentService.activateDocument(tabB)).resolves.toBe(true)
    if (!dirtyB) await expect(documentService.save()).resolves.toBe(true)
    await expect(documentService.activateDocument(tabA)).resolves.toBe(true)
    expect(desktopApi.setDirty).toHaveBeenLastCalledWith(dirtyB)
    desktopApi.writeBinaryFile.mockClear()
    desktopApi.setDirty.mockClear()
    if (action === '重新授权') desktopApi.isWriteAuthorized.mockResolvedValueOnce(false)
    desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection('B.mold', 0))

    await expect(action === '另存为' ? documentService.saveAs() : documentService.save()).resolves.toBe(false)

    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('B.mold')
    expect(desktopApi.writeBinaryFile).not.toHaveBeenCalled()
    expect(desktopApi.writeFile).not.toHaveBeenCalled()
    expect(documentStore).toMatchObject({ activeTabId: tabA, filePath: 'A.mold', dirty: false })
    expect(documentStore.snapshots.get(tabB)).toMatchObject({ filePath: 'B.mold', dirty: dirtyB })
    expect(desktopApi.setDirty).not.toHaveBeenCalledWith(!dirtyB)
  })

  it('另存为另一个标签正在编辑的文件时零写入，双方状态不变', async () => {
    const { documentStore, tabA, tabB } = await openNativePair()
    desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection('B.mold', 0))

    await expect(documentService.saveAs()).resolves.toBe(false)

    expect(desktopApi.writeBinaryFile).not.toHaveBeenCalled()
    expect(desktopApi.writeFile).not.toHaveBeenCalled()
    expect(documentStore.activeTabId).toBe(tabA)
    expect(documentStore).toMatchObject({ documentName: 'A.mold', dirty: true })
    expect(documentStore.snapshots.get(tabB)).toMatchObject({ documentName: 'B.mold', dirty: true })
    expect(errors.join('\n')).toContain('另一个标签')
  })

  it('目标标签未修改、切走再切回或取消关闭后仍拒绝；关闭目标标签后可以另存', async () => {
    const { documentStore, tabA, tabB } = await openNativePair()
    documentStore.snapshots.get(tabB)!.dirty = false
    await expect(documentService.activateDocument(tabB)).resolves.toBe(true)
    await expect(documentService.activateDocument(tabA)).resolves.toBe(true)
    desktopApi.saveFileDialog.mockResolvedValue(saveSelection('B.mold', 0))
    mocks.requestUnsaved.mockResolvedValue('cancel')

    await expect(documentService.saveAs()).resolves.toBe(false)
    expect(desktopApi.writeBinaryFile).not.toHaveBeenCalled()

    await expect(documentService.activateDocument(tabB)).resolves.toBe(true)
    documentService.markDirty()
    await expect(documentService.closeDocument(tabB)).resolves.toBe(false)
    expect(mocks.requestUnsaved).toHaveBeenCalledTimes(1)
    expect(documentStore.tabOrder).toContain(tabB)
    await expect(documentService.activateDocument(tabA)).resolves.toBe(true)
    await expect(documentService.saveAs()).resolves.toBe(false)
    expect(desktopApi.writeBinaryFile).not.toHaveBeenCalled()
    expect(documentStore.snapshots.get(tabB)).toMatchObject({ filePath: 'B.mold', dirty: true })

    mocks.requestUnsaved.mockResolvedValue('discard')
    await expect(documentService.closeDocument(tabB)).resolves.toBe(true)
    expect(documentStore.activeTabId).toBe(tabA)
    desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection('B.mold', 0))
    await expect(documentService.saveAs()).resolves.toBe(true)
    expect(desktopApi.writeBinaryFile).toHaveBeenCalledWith('B.mold', expect.any(String))
    expect(documentStore).toMatchObject({ documentName: 'B.mold', dirty: false })
  })

  it('交换格式导出不覆盖另一个标签正在编辑的 MOL 文件', async () => {
    const { documentStore, tabB } = await openNativePair({ path: 'B.mol', content: 'V2000' })
    const { findBoundDocumentTab } = await import('../../packages/core/src/services/document/documentFileTargets')
    expect(documentStore.snapshots.get(tabB)?.documentRef).toMatchObject({ id: 'B.mol' })
    expect(findBoundDocumentTab(documentStore.snapshots.get(tabB)!.documentRef!, documentStore.activeTabId)).toBe(tabB)

    desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection('B.mol', 0))
    await expect(documentService.export('mol-v3000')).resolves.toBe(false)
    expect(desktopApi.writeFile).not.toHaveBeenCalled()
  })

  it('纯二维副本不覆盖另一个标签的原生文档', async () => {
    const { documentStore } = await openNativePair()
    const { confirmService } = await import('../../packages/core/src/services/confirmService')
    vi.mocked(confirmService.request).mockResolvedValue(true)

    documentStore.pluginData = [binaryPlugin]
    desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection('B.mold', 0))
    await expect(documentService.exportPlainMold()).resolves.toBe(false)
    expect(desktopApi.writeBinaryFile).not.toHaveBeenCalled()
    expect(errors.join('\n')).toContain('另一个标签')
  })

  it('图片 SVG 导出不覆盖另一个标签的原生文档', async () => {
    const { documentStore } = await openNativePair()
    const { exportCanvasSvg } = await import('../../packages/core/src/services/export/exportService')

    desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection('B.mold', 0))
    await expect(exportCanvasSvg()).resolves.toBe(false)
    expect(desktopApi.writeFile).not.toHaveBeenCalled()
    expect(errors.join('\n')).toContain('另一个标签')
    expect(documentStore).toMatchObject({ documentName: 'A.mold', dirty: true })
  })

  function stubCanvasImage(deferEncoding = false) {
    const drawImage = vi.fn()
    const png = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' })
    let pending: ((value: Blob) => void) | null = null
    class ImageStub {
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      width = 10
      height = 10
      set src(_value: string) { this.onload?.() }
    }
    vi.stubGlobal('Image', ImageStub)
    vi.stubGlobal('document', {
      title: '',
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => ({ drawImage }),
        toBlob: (callback: (value: Blob) => void) => {
          if (deferEncoding) pending = callback
          else callback(png)
        },
      }),
    })
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:b09-02')
    vi.spyOn(URL, 'revokeObjectURL').mockReturnValue()
    return { finish: () => pending?.(png), hasPending: () => pending !== null }
  }

  it('图片 PNG 导出不覆盖另一个标签的原生文档', async () => {
    const { documentStore } = await openNativePair()
    const { exportCanvasPng } = await import('../../packages/core/src/services/export/exportService')
    stubCanvasImage()

    desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection('B.mold', 0))
    await expect(exportCanvasPng()).resolves.toBe(false)
    expect(desktopApi.writeBinaryFile).not.toHaveBeenCalled()
    expect(errors.join('\n')).toContain('另一个标签')
    expect(documentStore).toMatchObject({ documentName: 'A.mold', dirty: true })
  })

  it('PNG 编码延迟期间目标被另一个标签取得，完成编码后仍在写入前拒绝', async () => {
    const { documentStore, tabB } = await openNativePair()
    const { exportCanvasPng } = await import('../../packages/core/src/services/export/exportService')
    const encoding = stubCanvasImage(true)
    desktopApi.saveFileDialog
      .mockResolvedValueOnce(saveSelection('png-race.mold', 0))
      .mockResolvedValueOnce(saveSelection('png-race.mold', 0))

    const exporting = exportCanvasPng()
    await vi.waitFor(() => expect(encoding.hasPending()).toBe(true))
    await expect(documentService.activateDocument(tabB)).resolves.toBe(true)
    await expect(documentService.saveAs()).resolves.toBe(true)
    expect(documentStore).toMatchObject({ activeTabId: tabB, documentName: 'png-race.mold', dirty: false })
    encoding.finish()

    await expect(exporting).resolves.toBe(false)
    expect(desktopApi.writeBinaryFile.mock.calls.map((call) => call[0])).toEqual(['png-race.mold'])
    expect(errors.join('\n')).toContain('另一个标签')
  })

  function nmrPrediction() {
    return {
      nucleus: '1H',
      signals: [{ id: 's1', atomIndices: [0], delta: 7.36, tier: 1, sphere: 2, stat: { ncs: 12, range: 0.2 }, integral: 1, labile: false }],
      displayMolfile: '',
      meta: { engineVersion: '1.0.0', databaseVersion: '2026-03' },
    } as never
  }

  it('核磁 SVG 导出不覆盖另一个标签的原生文档，且不改动稿件的绑定或脏标记', async () => {
    const { documentStore } = await openNativePair()
    const { exportNmrSvg } = await import('../fixtures/nmrImages')

    desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection('B.mold', 0))
    await expect(exportNmrSvg(nmrPrediction())).resolves.toBe(false)
    expect(desktopApi.writeFile).not.toHaveBeenCalled()
    expect(errors.join('\n')).toContain('另一个标签')
    expect(documentStore).toMatchObject({ documentName: 'A.mold', dirty: true })
  })

  it('核磁 PNG 导出不覆盖另一个标签的原生文档，且不改动稿件的绑定或脏标记', async () => {
    const { documentStore } = await openNativePair()
    const { exportNmrPng } = await import('../fixtures/nmrImages')
    stubCanvasImage()

    desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection('B.mold', 0))
    await expect(exportNmrPng(nmrPrediction())).resolves.toBe(false)
    expect(desktopApi.writeBinaryFile).not.toHaveBeenCalled()
    expect(errors.join('\n')).toContain('另一个标签')
    expect(documentStore).toMatchObject({ documentName: 'A.mold', dirty: true })
  })

  it('恢复来源不占用文件：原件可以由真正打开它的标签保存，恢复标签仍不能写回', async () => {
    const { documentStore, tabA, tabB } = await openNativePair()
    const { pathReference } = await import('../../packages/core/src/platform/documents')
    const recovery = documentStore.snapshots.get(tabB)!
    recovery.documentRef = null
    recovery.filePath = null
    recovery.recoverySource = pathReference('A.mold')
    recovery.documentName = 'A-恢复副本.mold'
    recovery.dirty = true

    await expect(documentService.save()).resolves.toBe(true)
    expect(desktopApi.writeBinaryFile).toHaveBeenCalledWith('A.mold', expect.any(String))
    expect(documentStore.dirty).toBe(false)

    await expect(documentService.activateDocument(tabB)).resolves.toBe(true)
    desktopApi.saveFileDialog.mockResolvedValue(saveSelection('A.mold', 0))
    expect(await documentService.saveAs()).toBe(false)
    expect(desktopApi.writeBinaryFile).toHaveBeenCalledTimes(1)

    desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection('recovered-copy.mold', 0))
    await expect(documentService.saveAs()).resolves.toBe(true)
    expect(desktopApi.writeBinaryFile).toHaveBeenLastCalledWith('recovered-copy.mold', expect.any(String))
    expect(documentStore.recoverySource).toEqual(pathReference('A.mold'))
    desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection('A.mold', 0))
    await expect(documentService.saveAs()).resolves.toBe(false)
    expect(desktopApi.writeBinaryFile).toHaveBeenCalledTimes(2)
    expect(documentStore).toMatchObject({ documentName: 'recovered-copy.mold', dirty: false })
  })

  it('两份有修改的独立文件按各自目标保存全部', async () => {
    const { documentStore } = await openNativePair()

    await expect(documentService.saveAllAndClose()).resolves.toBe(true)

    expect(desktopApi.writeBinaryFile).toHaveBeenCalledTimes(2)
    expect(desktopApi.writeBinaryFile.mock.calls.map((call) => call[0])).toEqual(['A.mold', 'B.mold'])
    expect(documentStore.tabOrder.every((id) => !(documentStore.snapshots.get(id)?.dirty ?? documentStore.dirty))).toBe(true)
  })

  it('保存全部时第二份重新授权选中第一份已保存目标：不写不改绑，第一份结果保留，解决后可重试', async () => {
    const { documentStore, tabA, tabB } = await openNativePair()
    desktopApi.isWriteAuthorized.mockImplementation(async (path: string) => path === 'A.mold')
    desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection('A.mold', 0))

    await expect(documentService.saveAllAndClose()).resolves.toBe(false)

    expect(desktopApi.writeBinaryFile.mock.calls.map((call) => call[0])).toEqual(['A.mold'])
    expect(documentStore.snapshots.get(tabA)).toMatchObject({ documentName: 'A.mold', dirty: false })
    expect(documentStore).toMatchObject({ activeTabId: tabB, documentName: 'B.mold', dirty: true })
    expect(errors.join('\n')).toContain('另一个标签')

    desktopApi.isWriteAuthorized.mockResolvedValue(true)
    await expect(documentService.saveAllAndClose()).resolves.toBe(true)
    expect(desktopApi.writeBinaryFile.mock.calls.map((call) => call[0])).toEqual(['A.mold', 'B.mold'])
    expect(documentStore.dirty).toBe(false)
    expect(documentStore.snapshots.get(tabA)).toMatchObject({ dirty: false })
  })

  it.each(['A', 'B'])('从 %s 页保存全部：冲突不改盘上原件，重试后两个文件分别读回本页结构', async (start) => {
    const { readBinaryDocument, writeDocumentAtomic } = await import('../../shells/electron/main/documentManager')
    const { parseMoldContainer } = await import('../../packages/core/src/services/document/mold/moldContainer')
    const dir = await mkdtemp(join(tmpdir(), 'moldesign-b09-02-'))
    const a = join(dir, 'A.mold')
    const b = join(dir, 'B.mold')
    try {
      const originalA = sampleMold()
      const originalB = sampleMold(sampleKet.replace('"O"', '"N"'), [])
      await writeFile(a, originalA)
      await writeFile(b, originalB)
      const { documentStore, tabA, tabB } = await openNativePair({
        path: b, content: await readBinaryDocument(b), encoding: 'base64',
      }, a)
      const editedA = sampleKet.replace('"O"', '"F"')
      const editedB = sampleKet.replace('"O"', '"Cl"')
      mocks.editor.getKet.mockImplementation(async () => documentStore.activeTabId === tabA ? editedA : editedB)
      desktopApi.writeBinaryFile.mockImplementation(async (path: string, data: string) => {
        expect([a, b]).toContain(path)
        await writeDocumentAtomic(path, Buffer.from(data, 'base64'))
      })
      const historyA = documentStore.history
      const historyB = documentStore.snapshots.get(tabB)!.history
      desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection(b, 0))
      await expect(documentService.saveAs()).resolves.toBe(false)
      expect(desktopApi.writeBinaryFile).not.toHaveBeenCalled()
      expect(desktopApi.writeFile).not.toHaveBeenCalled()
      expect(errors).toHaveLength(1)
      expect(errors[0]).toContain('B.mold')
      expect(documentStore.history).toBe(historyA)
      expect(documentStore.snapshots.get(tabB)!.history).toBe(historyB)
      expect(await readFile(a)).toEqual(Buffer.from(originalA))
      expect(await readFile(b)).toEqual(Buffer.from(originalB))

      if (start === 'B') await expect(documentService.activateDocument(tabB)).resolves.toBe(true)
      desktopApi.isWriteAuthorized.mockImplementation(async (path: string) => path === a)
      desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection(a, 0))
      await expect(documentService.saveAllAndClose()).resolves.toBe(false)
      expect(desktopApi.writeBinaryFile.mock.calls.map(([path]) => path)).toEqual([a])
      expect(documentStore).toMatchObject({ activeTabId: tabB, filePath: b, dirty: true })
      expect(documentStore.snapshots.get(tabA)).toMatchObject({ filePath: a, dirty: false })
      const savedA = await readFile(a)
      expect(parseMoldContainer(savedA).ket).toBe(editedA)
      expect(await readFile(b)).toEqual(Buffer.from(originalB))

      desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection(b, 0))
      await expect(documentService.saveAllAndClose()).resolves.toBe(true)
      expect(desktopApi.writeBinaryFile.mock.calls.map(([path]) => path)).toEqual([a, b])
      expect(await readFile(a)).toEqual(savedA)
      expect(parseMoldContainer(await readFile(b)).ket).toBe(editedB)
      expect(documentStore.dirty).toBe(false)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  function snapshotOf(ket: string) {
    return {
      scope: 'document' as const,
      ket,
      presentation: { overrides: { mol: 'mol0', atoms: {}, bonds: {}, bondWidths: {} }, highlights: [], brackets: [] },
      dropped: 0,
    }
  }

  it('图片导出在等待保存框前固定发起稿，A→B→A 之后的编辑不混入', async () => {
    const { documentStore, tabA, tabB } = await openNativePair()
    const { exportCanvasSvg } = await import('../../packages/core/src/services/export/exportService')
    mocks.editor.getCanvasSnapshot.mockResolvedValueOnce(snapshotOf('A-old'))
    mocks.editor.captureCanvasSvg.mockImplementation(async (ket: string) => `<svg>${ket}</svg>`)
    const dialog = deferred<{ path: string; formatIndex: number } | null>()
    desktopApi.saveFileDialog.mockReturnValueOnce(dialog.promise)

    const exporting = exportCanvasSvg()
    await vi.waitFor(() => expect(mocks.editor.captureCanvasSvg).toHaveBeenCalledExactlyOnceWith('A-old', snapshotOf('A-old').presentation))
    await expect(documentService.activateDocument(tabB)).resolves.toBe(true)
    await expect(documentService.activateDocument(tabA)).resolves.toBe(true)
    documentService.markDirty()
    dialog.resolve(saveSelection('snapshot.svg', 0))

    await expect(exporting).resolves.toBe(true)
    expect(desktopApi.writeFile).toHaveBeenCalledExactlyOnceWith('snapshot.svg', '<svg>A-old</svg>')
    expect(documentStore).toMatchObject({ activeTabId: tabA, dirty: true })
  })

  it('编码期间目标被其它标签取得时，最终写入前重查并拒绝', async () => {
    const { documentStore, tabA, tabB } = await openNativePair()
    const { exportCanvasSvg } = await import('../../packages/core/src/services/export/exportService')
    const content = deferred<ReturnType<typeof snapshotOf>>()
    let snapshotCalls = 0
    mocks.editor.getCanvasSnapshot.mockImplementation(async () => {
      snapshotCalls += 1
      if (snapshotCalls === 1) return content.promise
      return snapshotOf(JSON.stringify({ root: { nodes: [] } }))
    })
    mocks.editor.captureCanvasSvg.mockImplementation(async (ket: string) => `<svg>${ket}</svg>`)
    desktopApi.saveFileDialog
      .mockResolvedValueOnce(saveSelection('race.mold', 0))
      .mockResolvedValueOnce(saveSelection('race.mold', 0))

    const exporting = exportCanvasSvg()
    await vi.waitFor(() => expect(snapshotCalls).toBe(1))
    await expect(documentService.activateDocument(tabB)).resolves.toBe(true)
    await expect(documentService.saveAs()).resolves.toBe(true)
    expect(documentStore).toMatchObject({ activeTabId: tabB, documentName: 'race.mold', dirty: false })
    await expect(documentService.activateDocument(tabA)).resolves.toBe(true)
    content.resolve(snapshotOf('A-old'))

    await expect(exporting).resolves.toBe(false)
    expect(desktopApi.writeFile).not.toHaveBeenCalled()
    expect(errors.join('\n')).toContain('另一个标签')
    expect(documentStore).toMatchObject({ activeTabId: tabA, documentName: 'A.mold', dirty: true })
    expect(documentStore.snapshots.get(tabB)).toMatchObject({ documentName: 'race.mold', dirty: false })
  })

  it('导出写壳调用未返回时，排队的另存不得执行或绑定同一路径', async () => {
    const { documentStore } = await openNativePair()
    const { exportCanvasSvg } = await import('../../packages/core/src/services/export/exportService')
    const write = deferred<void>()
    desktopApi.writeFile.mockImplementationOnce(() => write.promise)
    desktopApi.saveFileDialog
      .mockResolvedValueOnce(saveSelection('write-gate.mold', 0))
      .mockResolvedValueOnce(saveSelection('write-gate.mold', 0))

    const exporting = exportCanvasSvg()
    await vi.waitFor(() => expect(desktopApi.writeFile).toHaveBeenCalledOnce())
    const saving = documentService.saveAs()
    await Promise.resolve()
    expect(desktopApi.saveFileDialog).toHaveBeenCalledOnce()
    expect(desktopApi.writeBinaryFile).not.toHaveBeenCalled()
    write.resolve()

    await expect(exporting).resolves.toBe(true)
    await expect(saving).resolves.toBe(true)
    expect(desktopApi.writeFile).toHaveBeenCalledOnce()
    expect(desktopApi.writeBinaryFile).toHaveBeenCalledExactlyOnceWith('write-gate.mold', expect.any(String))
    expect(documentStore).toMatchObject({ documentName: 'write-gate.mold', dirty: false })
  })

  it('同路径再次导出按已有队列顺序完成，不增加占用记录或死锁', async () => {
    const { documentStore } = await openNativePair()
    const { exportCanvasSvg } = await import('../../packages/core/src/services/export/exportService')
    const firstWrite = deferred<void>()
    desktopApi.writeFile.mockImplementationOnce(() => firstWrite.promise)
    desktopApi.saveFileDialog.mockResolvedValue(saveSelection('same.svg', 0))

    const first = exportCanvasSvg()
    await vi.waitFor(() => expect(desktopApi.writeFile).toHaveBeenCalledOnce())
    const second = exportCanvasSvg()
    await Promise.resolve()
    expect(desktopApi.writeFile).toHaveBeenCalledOnce()
    firstWrite.resolve()

    await expect(first).resolves.toBe(true)
    await expect(second).resolves.toBe(true)
    expect(desktopApi.writeFile.mock.calls.map((call) => call[0])).toEqual(['same.svg', 'same.svg'])
    expect(documentStore).toMatchObject({ documentName: 'A.mold', dirty: true })
  })

  it('导出发起标签关闭并重建后，迟到内容不覆盖新标签刚打开的同名目标', async () => {
    const { documentStore, tabA } = await openNativePair()
    const { exportCanvasSvg } = await import('../../packages/core/src/services/export/exportService')
    const { moldBytesToBase64 } = await import('../../packages/core/src/services/document/mold/moldContainer')
    const content = deferred<ReturnType<typeof snapshotOf>>()
    mocks.editor.getCanvasSnapshot.mockReturnValueOnce(content.promise)
    mocks.editor.captureCanvasSvg.mockResolvedValue('<svg>late-A</svg>')
    mocks.requestUnsaved.mockResolvedValue('discard')
    desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection('returned.mold', 0))

    const exporting = exportCanvasSvg()
    await vi.waitFor(() => expect(mocks.editor.getCanvasSnapshot).toHaveBeenCalledOnce())
    await expect(documentService.closeDocument(tabA)).resolves.toBe(true)
    desktopApi.openFileDialog.mockResolvedValueOnce({ path: 'returned.mold', content: moldBytesToBase64(sampleMold()), encoding: 'base64' })
    await expect(documentService.openDocument()).resolves.toBe(true)
    const replacement = documentStore.activeTabId
    expect(replacement).not.toBe(tabA)
    expect(documentStore.documentRef).toMatchObject({ id: 'returned.mold' })
    content.resolve(snapshotOf('old-A'))

    await expect(exporting).rejects.toThrow('发起图稿在取快照期间发生切换或修改')
    expect(desktopApi.writeFile).not.toHaveBeenCalled()
    expect(documentStore).toMatchObject({ activeTabId: replacement, documentName: 'returned.mold' })
  })

  it('发起稿的内容已固定后标签才关闭：最终写入仍因来源消失而拒绝，不把空闲当允许', async () => {
    const { documentStore, tabA, tabB } = await openNativePair()
    const { exportCanvasSvg } = await import('../../packages/core/src/services/export/exportService')
    const dialog = deferred<{ path: string; formatIndex: number } | null>()
    desktopApi.saveFileDialog.mockReturnValueOnce(dialog.promise)
    mocks.editor.captureCanvasSvg.mockResolvedValue('<svg>captured-A</svg>')
    mocks.requestUnsaved.mockResolvedValue('discard')

    const exporting = exportCanvasSvg()
    await vi.waitFor(() => expect(mocks.editor.captureCanvasSvg).toHaveBeenCalledOnce())
    await expect(documentService.closeActiveDocument()).resolves.toBe(true)
    expect(documentStore).toMatchObject({ activeTabId: tabB, documentName: 'B.mold' })
    dialog.resolve(saveSelection('free-after-close.svg', 0))

    await expect(exporting).resolves.toBe(false)
    expect(desktopApi.writeFile).not.toHaveBeenCalled()
    expect(errors.join('\n')).toContain('已关闭')
    expect(documentStore.tabOrder).toEqual([tabB])
    expect(documentStore.tabOrder).not.toContain(tabA)
  })

  it('快照返回前切到 B：不复用原结构配新样式，停止编码且不调用捕获或写入', async () => {
    const { documentStore, tabA, tabB } = await openNativePair()
    const { exportCanvasSvg } = await import('../../packages/core/src/services/export/exportService')
    const snapshot = deferred<ReturnType<typeof snapshotOf>>()
    mocks.editor.getCanvasSnapshot.mockReturnValueOnce(snapshot.promise)
    desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection('wrong-style.svg', 0))

    const exporting = exportCanvasSvg()
    await vi.waitFor(() => expect(mocks.editor.getCanvasSnapshot).toHaveBeenCalledOnce())
    await expect(documentService.activateDocument(tabB)).resolves.toBe(true)
    snapshot.resolve(snapshotOf('A-old'))

    await expect(exporting).rejects.toThrow('发起图稿在取快照期间发生切换或修改')
    expect(mocks.editor.captureCanvasSvg).not.toHaveBeenCalled()
    expect(desktopApi.writeFile).not.toHaveBeenCalled()
    expect(documentStore).toMatchObject({ activeTabId: tabB, documentName: 'B.mold', dirty: true })
    expect(documentStore.snapshots.get(tabA)).toMatchObject({ documentName: 'A.mold', dirty: true })
  })

  it('快照返回前同一稿发生编辑：修订不再匹配，停止编码且不写入', async () => {
    const { documentStore } = await openNativePair()
    const { exportCanvasSvg } = await import('../../packages/core/src/services/export/exportService')
    const snapshot = deferred<ReturnType<typeof snapshotOf>>()
    mocks.editor.getCanvasSnapshot.mockReturnValueOnce(snapshot.promise)
    desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection('stale.svg', 0))

    const exporting = exportCanvasSvg()
    await vi.waitFor(() => expect(mocks.editor.getCanvasSnapshot).toHaveBeenCalledOnce())
    documentService.markDirty()
    snapshot.resolve(snapshotOf('A-old'))

    await expect(exporting).rejects.toThrow('发起图稿在取快照期间发生切换或修改')
    expect(mocks.editor.captureCanvasSvg).not.toHaveBeenCalled()
    expect(desktopApi.writeFile).not.toHaveBeenCalled()
    expect(documentStore.dirty).toBe(true)
  })

  it('关闭最后一页的保存框未决时排队的导出不作用于随后新建的空白页', async () => {
    const { documentStore } = await import('../../packages/core/src/services/document/documentStore')
    const { moldBytesToBase64 } = await import('../../packages/core/src/services/document/mold/moldContainer')
    const tabA = documentStore.activeTabId
    desktopApi.openFileDialog.mockResolvedValueOnce({ path: 'only.mold', content: moldBytesToBase64(sampleMold()), encoding: 'base64' })
    await expect(documentService.openDocument()).resolves.toBe(true)
    documentService.markDirty()
    desktopApi.isWriteAuthorized.mockResolvedValue(false)
    mocks.requestUnsaved.mockResolvedValue('save')
    const closeSave = deferred<{ path: string; formatIndex: number } | null>()
    desktopApi.saveFileDialog.mockReturnValueOnce(closeSave.promise)

    const closing = documentService.closeActiveDocument()
    await vi.waitFor(() => expect(desktopApi.saveFileDialog).toHaveBeenCalledOnce())
    const exporting = documentService.export('mol-v3000')
    await Promise.resolve()
    expect(desktopApi.saveFileDialog).toHaveBeenCalledOnce()
    expect(mocks.editor.getMolfile).not.toHaveBeenCalled()
    expect(desktopApi.writeFile).not.toHaveBeenCalled()
    desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection('late-export.mol', 0))
    closeSave.resolve(saveSelection('closed-after-save.mold', 0))

    await expect(closing).resolves.toBe(true)
    await expect(exporting).resolves.toBe(false)
    expect(desktopApi.writeFile).not.toHaveBeenCalled()
    expect(desktopApi.saveFileDialog).toHaveBeenCalledOnce()
    expect(desktopApi.writeBinaryFile).toHaveBeenCalledExactlyOnceWith('closed-after-save.mold', expect.any(String))
    expect(documentStore.activeTabId).not.toBe(tabA)
    expect(documentStore).toMatchObject({ documentName: '未命名', documentRef: null, dirty: false })
  })

  it('关闭 A 后切到已绑定的 B：等待期间入队的导出安全中止，不导出 B', async () => {
    const { documentStore, tabA, tabB } = await openNativePair()
    documentService.markDirty()
    desktopApi.isWriteAuthorized.mockResolvedValue(false)
    mocks.requestUnsaved.mockResolvedValue('save')
    const closeSave = deferred<{ path: string; formatIndex: number } | null>()
    desktopApi.saveFileDialog.mockReturnValueOnce(closeSave.promise)

    const closing = documentService.closeActiveDocument()
    await vi.waitFor(() => expect(desktopApi.saveFileDialog).toHaveBeenCalledOnce())
    const exporting = documentService.export('mol-v3000')
    await Promise.resolve()
    expect(desktopApi.saveFileDialog).toHaveBeenCalledOnce()
    closeSave.resolve(saveSelection('closed-a-saved.mold', 0))

    await expect(closing).resolves.toBe(true)
    await expect(exporting).resolves.toBe(false)
    expect(desktopApi.saveFileDialog).toHaveBeenCalledOnce()
    expect(desktopApi.writeFile).not.toHaveBeenCalled()
    expect(documentStore).toMatchObject({ activeTabId: tabB, documentName: 'B.mold', dirty: true })
    expect(documentStore.tabOrder).toEqual([tabB])
    expect(documentStore.tabOrder).not.toContain(tabA)
  })

  it('取消关闭仍由原 A 正常导出，不因来源校验误拒', async () => {
    const { documentStore, tabA } = await openNativePair()
    desktopApi.isWriteAuthorized.mockResolvedValue(false)
    mocks.requestUnsaved.mockResolvedValue('save')
    const closeSave = deferred<{ path: string; formatIndex: number } | null>()
    desktopApi.saveFileDialog.mockReturnValueOnce(closeSave.promise)

    const closing = documentService.closeActiveDocument()
    await vi.waitFor(() => expect(desktopApi.saveFileDialog).toHaveBeenCalledOnce())
    const exporting = documentService.export('mol-v3000')
    await Promise.resolve()
    desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection('after-cancel.mol', 0))
    closeSave.resolve(null)

    await expect(closing).resolves.toBe(false)
    await expect(exporting).resolves.toBe(true)
    expect(desktopApi.writeFile).toHaveBeenCalledExactlyOnceWith('after-cancel.mol', 'v3000-content')
    expect(documentStore).toMatchObject({ activeTabId: tabA, documentName: 'A.mold', dirty: true })
  })

  it('同一轮连续两次关闭只关发起时的第一张稿，第二张不误关', async () => {
    const { documentStore, tabA, tabB } = await openNativePair()
    documentStore.dirty = false
    const first = documentService.closeActiveDocument()
    const second = documentService.closeActiveDocument()

    await expect(first).resolves.toBe(true)
    await expect(second).resolves.toBe(false)
    expect(documentStore.tabOrder).toEqual([tabB])
    expect(documentStore).toMatchObject({ activeTabId: tabB, documentName: 'B.mold', dirty: true })
    expect(documentStore.tabOrder).not.toContain(tabA)
  })

  it('关闭 A 后切到 B：此前排队保存、另存和导出为原生稿都不作用于 B', async () => {
    const { documentStore, tabB } = await openNativePair()
    documentService.markDirty()
    desktopApi.isWriteAuthorized.mockResolvedValue(false)
    mocks.requestUnsaved.mockResolvedValue('save')
    const closeSave = deferred<{ path: string; formatIndex: number } | null>()
    desktopApi.saveFileDialog.mockReturnValueOnce(closeSave.promise)

    const closing = documentService.closeActiveDocument()
    await vi.waitFor(() => expect(desktopApi.saveFileDialog).toHaveBeenCalledOnce())
    const saving = documentService.save()
    const savingAs = documentService.saveAs()
    const exportingNative = documentService.export('mold')
    await Promise.resolve()
    desktopApi.saveFileDialog
      .mockResolvedValueOnce(saveSelection('late-save-as.mold', 0))
      .mockResolvedValueOnce(saveSelection('late-native-export.mold', 0))
    closeSave.resolve(saveSelection('closed-a.mold', 0))

    await expect(closing).resolves.toBe(true)
    await expect(saving).resolves.toBe(false)
    await expect(savingAs).resolves.toBe(false)
    await expect(exportingNative).resolves.toBe(false)
    expect(desktopApi.saveFileDialog).toHaveBeenCalledOnce()
    expect(desktopApi.writeBinaryFile).toHaveBeenCalledExactlyOnceWith('closed-a.mold', expect.any(String))
    expect(documentStore).toMatchObject({ activeTabId: tabB, documentName: 'B.mold', dirty: true })
  })

  it('Windows 大小写、反斜杠与点段指向同一文件时仍拒绝覆盖', async () => {
    const { moldBytesToBase64 } = await import('../../packages/core/src/services/document/mold/moldContainer')
    const content = moldBytesToBase64(sampleMold())
    const { documentStore, tabB } = await openNativePair({ path: 'c:\\docs\\b.mold', content, encoding: 'base64' }, 'C:\\Docs\\A.mold')
    desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection('C:/DOCS/sub/../B.mold', 0))

    await expect(documentService.saveAs()).resolves.toBe(false)

    expect(desktopApi.writeBinaryFile).not.toHaveBeenCalled()
    expect(documentStore).toMatchObject({ documentName: 'A.mold', filePath: 'C:\\Docs\\A.mold', dirty: true })
    expect(documentStore.snapshots.get(tabB)).toMatchObject({ documentName: 'b.mold', filePath: 'c:\\docs\\b.mold', dirty: true })
  })

  it('不同目录下的同名文件不被误当作同一占用', async () => {
    const { moldBytesToBase64 } = await import('../../packages/core/src/services/document/mold/moldContainer')
    const content = moldBytesToBase64(sampleMold())
    await openNativePair({ path: 'C:\\Docs\\other\\same.mold', content, encoding: 'base64' }, 'C:\\Docs\\same.mold')

    await expect(documentService.saveAllAndClose()).resolves.toBe(true)
    expect(desktopApi.writeBinaryFile.mock.calls.map((call) => call[0])).toEqual(['C:\\Docs\\same.mold', 'C:\\Docs\\other\\same.mold'])
  })

  it('占用查找跳过发起标签后继续找，不因为自身排在最前就误认为空闲', async () => {
    const { documentStore, currentSnapshot } = await import('../../packages/core/src/services/document/documentStore')
    const { pathReference } = await import('../../packages/core/src/platform/documents')
    const { findBoundDocumentTab } = await import('../../packages/core/src/services/document/documentFileTargets')
    const active = documentStore.activeTabId
    documentStore.documentRef = pathReference('same.mold')
    documentStore.filePath = 'same.mold'
    const duplicate = currentSnapshot()
    duplicate.id = 'other-holder'
    duplicate.documentRef = pathReference('SAME.MOLD')
    duplicate.filePath = 'SAME.MOLD'
    documentStore.tabOrder.push('other-holder')
    documentStore.snapshots.set('other-holder', duplicate)

    expect(findBoundDocumentTab(pathReference('same.mold'))).toBe(active)
    expect(findBoundDocumentTab(pathReference('same.mold'), active)).toBe('other-holder')
  })

  it('关闭触发保存时磁盘失败：不关闭、不清星号、不改绑，也不误写下一个标签', async () => {
    const { documentStore, tabA, tabB } = await openNativePair()
    desktopApi.writeBinaryFile.mockRejectedValueOnce(new Error('disk full'))
    mocks.requestUnsaved.mockResolvedValue('save')

    await expect(documentService.closeActiveDocument()).resolves.toBe(false)

    expect(desktopApi.writeBinaryFile).toHaveBeenCalledExactlyOnceWith('A.mold', expect.any(String))
    expect(documentStore).toMatchObject({ activeTabId: tabA, documentName: 'A.mold', dirty: true })
    expect(documentStore.tabOrder).toEqual([tabA, tabB])
    expect(documentStore.snapshots.get(tabB)).toMatchObject({ documentName: 'B.mold', dirty: true })
    expect(errors.join('\n')).toContain('disk full')
  })

  it('普通保存等待壳写入时继续编辑，写成功只确认旧修订、新修改仍带星号', async () => {
    const { documentStore } = await openNativePair()
    const write = deferred<void>()
    desktopApi.writeBinaryFile.mockImplementationOnce(() => write.promise)

    const saving = documentService.save()
    await vi.waitFor(() => expect(desktopApi.writeBinaryFile).toHaveBeenCalledOnce())
    documentService.markDirty()
    write.resolve()

    await expect(saving).resolves.toBe(true)
    expect(documentStore).toMatchObject({ activeTabId: documentStore.activeTabId, documentName: 'A.mold', dirty: true })
    expect(documentService.getState().tabs.find((tab) => tab.id === documentStore.activeTabId)?.dirty).toBe(true)
  })

  it('图片导出写壳失败：返回失败，不改绑定、不清星号、不改标签状态', async () => {
    const { documentStore, tabA } = await openNativePair()
    const { exportCanvasSvg } = await import('../../packages/core/src/services/export/exportService')
    desktopApi.writeFile.mockRejectedValueOnce(new Error('export disk full'))
    desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection('failed.svg', 0))

    await expect(exportCanvasSvg()).resolves.toBe(false)
    expect(documentStore).toMatchObject({ activeTabId: tabA, documentName: 'A.mold', documentRef: { id: 'A.mold' }, dirty: true })
    expect(errors.join('\n')).toContain('export disk full')
  })

  it('工作区核磁 PNG 已在手，活动 B 无关且仍然开着时也写原谱到空闲路径', async () => {
    const { documentStore, tabB } = await openNativePair()
    const { exportNmrPng } = await import('../fixtures/nmrImages')
    await expect(documentService.activateDocument(tabB)).resolves.toBe(true)
    stubCanvasImage()
    desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection('free-nmr.png', 0))

    await expect(exportNmrPng(nmrPrediction())).resolves.toBe(true)

    expect(desktopApi.writeBinaryFile).toHaveBeenCalledOnce()
    expect(desktopApi.writeBinaryFile.mock.calls[0][0]).toBe('free-nmr.png')
    expect(errors).toEqual([])
    expect(documentStore).toMatchObject({ activeTabId: tabB, documentName: 'B.mold', dirty: true })
  })

  it('核磁 PNG 编码期间目标被 B 取得：完成编码后零写入并以占用错误返回', async () => {
    const { documentStore, tabB } = await openNativePair()
    const { exportNmrPng } = await import('../fixtures/nmrImages')
    const encoding = stubCanvasImage(true)
    desktopApi.saveFileDialog
      .mockResolvedValueOnce(saveSelection('nmr-race.mold', 0))
      .mockResolvedValueOnce(saveSelection('nmr-race.mold', 0))

    const exporting = exportNmrPng(nmrPrediction())
    await vi.waitFor(() => expect(encoding.hasPending()).toBe(true))
    await expect(documentService.activateDocument(tabB)).resolves.toBe(true)
    await expect(documentService.saveAs()).resolves.toBe(true)
    expect(desktopApi.writeBinaryFile).toHaveBeenCalledOnce()
    expect(documentStore).toMatchObject({ activeTabId: tabB, documentName: 'nmr-race.mold', dirty: false })
    encoding.finish()

    await expect(exporting).resolves.toBe(false)
    expect(desktopApi.writeBinaryFile).toHaveBeenCalledOnce()
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('nmr-race.mold')
    expect(errors[0]).toContain('另一个标签')
  })

  it('核磁成果仍不能覆盖任一恢复副本受保护的原件', async () => {
    const { documentStore, tabB } = await openNativePair()
    const { pathReference } = await import('../../packages/core/src/platform/documents')
    const { exportNmrSvg } = await import('../fixtures/nmrImages')
    const recovery = documentStore.snapshots.get(tabB)!
    recovery.documentRef = null
    recovery.filePath = null
    recovery.recoverySource = pathReference('protected.mold')
    desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection('protected.mold', 0))

    await expect(exportNmrSvg(nmrPrediction())).resolves.toBe(false)

    expect(desktopApi.writeFile).not.toHaveBeenCalled()
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('恢复')
    expect(errors[0]).toContain('原件')
    expect(documentStore).toMatchObject({ documentName: 'A.mold', dirty: true })
    expect(documentStore.snapshots.get(tabB)?.recoverySource).toEqual(pathReference('protected.mold'))
  })

  it('真实保存写失败即使文案含占用字样也仍走原异常保护并报告未保存', async () => {
    const { documentStore } = await openNativePair()
    const notices = captureConflictNotices()
    desktopApi.setDirty.mockClear()
    desktopApi.writeBinaryFile.mockRejectedValueOnce(new Error('目标文件“B.mold”正在另一个标签中打开，请关闭该标签或选择其他文件。'))

    await expect(documentService.save()).resolves.toBe(false)

    expect(desktopApi.writeBinaryFile).toHaveBeenCalledOnce()
    expect(desktopApi.setDirty).toHaveBeenCalledWith(true)
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('文档操作失败：')
    expect(errors[0]).toContain('另一个标签')
    expect(documentStore).toMatchObject({ documentName: 'A.mold', documentRef: { id: 'A.mold' }, dirty: true })
    expect(notices).toHaveLength(0)
  })

  it('F-089 同名写入错误即使带目标引用和标签也不提供直达动作', async () => {
    const { documentStore, tabB } = await openNativePair()
    const notices = captureConflictNotices()
    const failure = Object.assign(new Error('模拟底层报告的写入失败'), {
      name: 'DocumentTargetOccupiedError',
      target: documentStore.snapshots.get(tabB)?.documentRef,
      holderTabId: tabB,
    })
    expect(failure.target).toMatchObject({ id: 'B.mold' })
    desktopApi.setDirty.mockClear()
    desktopApi.writeBinaryFile.mockRejectedValueOnce(failure)

    await expect(documentService.save()).resolves.toBe(false)

    expect(desktopApi.writeBinaryFile).toHaveBeenCalledOnce()
    expect(desktopApi.setDirty).toHaveBeenCalledWith(true)
    expect(notices).toHaveLength(0)
    expect(errors).toEqual(['文档操作失败：模拟底层报告的写入失败'])
  })

  type ConflictNotice = { target: DocumentReference; holderTabId: string }
  function captureConflictNotices() {
    const notices: ConflictNotice[] = []
    documentService.configure({
      onError: (text, conflict) => {
        errors.push(text)
        if (conflict) notices.push(conflict as ConflictNotice)
      },
    })
    return notices
  }

  it('占用拒绝使用实际文件名和指定正文，并向通知交付原持有标签与目标引用', async () => {
    const { documentStore, tabB } = await openNativePair()
    const notices = captureConflictNotices()
    desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection('B.mold', 0))

    await expect(documentService.saveAs()).resolves.toBe(false)

    expect(desktopApi.writeBinaryFile).not.toHaveBeenCalled()
    expect(desktopApi.writeFile).not.toHaveBeenCalled()
    expect(errors).toEqual(['B.mold 正在另一个标签里编辑，不能覆盖。请先关闭那个标签，或换一个文件名。'])
    expect(notices).toHaveLength(1)
    expect(notices[0].holderTabId).toBe(tabB)
    expect(notices[0].target).toMatchObject({ id: 'B.mold', displayName: 'B.mold' })
    expect(documentStore).toMatchObject({ activeTabId: documentStore.activeTabId, documentName: 'A.mold', dirty: true })
    expect(documentStore.activeTabId).not.toBe(tabB)
  })

  it('提示正文随另一个实际显示文件名变化', async () => {
    const { moldBytesToBase64 } = await import('../../packages/core/src/services/document/mold/moldContainer')
    const { tabB } = await openNativePair({ path: 'final-report.mold', content: moldBytesToBase64(sampleMold()), encoding: 'base64' })
    const notices = captureConflictNotices()
    desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection('final-report.mold', 0))

    await expect(documentService.saveAs()).resolves.toBe(false)

    expect(errors).toEqual(['final-report.mold 正在另一个标签里编辑，不能覆盖。请先关闭那个标签，或换一个文件名。'])
    expect(notices[0]).toMatchObject({ holderTabId: tabB, target: { displayName: 'final-report.mold' } })
    expect(desktopApi.writeBinaryFile).not.toHaveBeenCalled()
  })

  it('英文界面同步给出英文文件名正文和切换标签动作', async () => {
    const { setSessionLocale } = await import('../../shared/i18n')
    setSessionLocale('en')
    try {
      const { tabB } = await openNativePair()
      const notices = captureConflictNotices()
      desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection('B.mold', 0))

      await expect(documentService.saveAs()).resolves.toBe(false)

      expect(errors).toEqual(["B.mold is being edited in another tab and cannot be overwritten. Close that tab first, or choose a different file name."])
      expect(notices[0]).toMatchObject({ holderTabId: tabB, target: { displayName: 'B.mold' } })
    } finally {
      setSessionLocale('zh-CN')
    }
  })

  it('通知动作只激活原持有标签，不重放保存、不写入、不改变未保存状态', async () => {
    const { documentStore, tabA, tabB } = await openNativePair()
    const notices = captureConflictNotices()
    desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection('B.mold', 0))
    await expect(documentService.saveAs()).resolves.toBe(false)
    const notice = notices[0]
    const beforeWrites = [desktopApi.writeBinaryFile.mock.calls.length, desktopApi.writeFile.mock.calls.length] as const

    await expect(documentService.activateOccupiedTarget(notice.target, notice.holderTabId)).resolves.toBe(true)

    expect(documentStore.activeTabId).toBe(tabB)
    expect(documentStore.snapshots.get(tabA)).toMatchObject({ documentName: 'A.mold', dirty: true })
    expect(documentStore).toMatchObject({ documentName: 'B.mold', dirty: true })
    expect([desktopApi.writeBinaryFile.mock.calls.length, desktopApi.writeFile.mock.calls.length]).toEqual(beforeWrites)
    expect(errors).toHaveLength(1)
  })

  it('点击旧通知时原持有标签已关闭，不激活其他标签', async () => {
    const { documentStore, tabA, tabB } = await openNativePair()
    const notices = captureConflictNotices()
    desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection('B.mold', 0))
    await expect(documentService.saveAs()).resolves.toBe(false)
    mocks.requestUnsaved.mockResolvedValue('discard')
    await expect(documentService.closeDocument(tabB)).resolves.toBe(true)
    const beforeWrites = desktopApi.writeBinaryFile.mock.calls.length

    await expect(documentService.activateOccupiedTarget(notices[0].target, notices[0].holderTabId)).resolves.toBe(false)

    expect(documentStore.activeTabId).toBe(tabA)
    expect(documentStore.tabOrder).not.toContain(tabB)
    expect(desktopApi.writeBinaryFile).toHaveBeenCalledTimes(beforeWrites)
  })

  it('点击旧通知时原持有标签已改绑，不激活它也不激活新占用者', async () => {
    const { documentStore, tabA, tabB } = await openNativePair()
    const notices = captureConflictNotices()
    desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection('B.mold', 0))
    await expect(documentService.saveAs()).resolves.toBe(false)
    await expect(documentService.activateDocument(tabB)).resolves.toBe(true)
    desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection('C.mold', 0))
    await expect(documentService.saveAs()).resolves.toBe(true)
    await expect(documentService.activateDocument(tabA)).resolves.toBe(true)
    const writesBefore = desktopApi.writeBinaryFile.mock.calls.length

    await expect(documentService.activateOccupiedTarget(notices[0].target, notices[0].holderTabId)).resolves.toBe(false)

    expect(documentStore.activeTabId).toBe(tabA)
    expect(documentStore.snapshots.get(tabB)).toMatchObject({ documentName: 'C.mold' })
    expect(desktopApi.writeBinaryFile).toHaveBeenCalledTimes(writesBefore)
  })

  it('原占用标签关闭后目标被新标签占用，旧通知不能跳到新占用者', async () => {
    const { documentStore, tabA, tabB } = await openNativePair()
    const notices = captureConflictNotices()
    desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection('B.mold', 0))
    await expect(documentService.saveAs()).resolves.toBe(false)
    mocks.requestUnsaved.mockResolvedValue('discard')
    await expect(documentService.closeDocument(tabB)).resolves.toBe(true)
    const { moldBytesToBase64 } = await import('../../packages/core/src/services/document/mold/moldContainer')
    desktopApi.openFileDialog.mockResolvedValueOnce({ path: 'B.mold', content: moldBytesToBase64(sampleMold()), encoding: 'base64' })
    await expect(documentService.openDocument()).resolves.toBe(true)
    const replacement = documentStore.activeTabId
    expect(replacement).not.toBe(tabA)
    await expect(documentService.activateDocument(tabA)).resolves.toBe(true)
    const writesBefore = desktopApi.writeBinaryFile.mock.calls.length

    await expect(documentService.activateOccupiedTarget(notices[0].target, notices[0].holderTabId)).resolves.toBe(false)

    expect(documentStore.activeTabId).toBe(tabA)
    expect(documentStore.tabOrder).toContain(replacement)
    expect(replacement).not.toBe(tabB)
    expect(desktopApi.writeBinaryFile).toHaveBeenCalledTimes(writesBefore)
  })

  it('关闭占用标签的排队动作之后，点通知的激活再复核并发现标签消失', async () => {
    const { documentStore, tabB } = await openNativePair()
    const notices = captureConflictNotices()
    desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection('B.mold', 0))
    await expect(documentService.saveAs()).resolves.toBe(false)
    mocks.requestUnsaved.mockResolvedValue('discard')

    const closing = documentService.closeDocument(tabB)
    const switching = documentService.activateOccupiedTarget(notices[0].target, notices[0].holderTabId)
    await expect(closing).resolves.toBe(true)
    await expect(switching).resolves.toBe(false)

    expect(documentStore.tabOrder).not.toContain(tabB)
    expect(documentStore.activeTabId).not.toBe(tabB)
    expect(desktopApi.writeBinaryFile).not.toHaveBeenCalled()
  })

  it('取消关闭占用标签后旧通知仍可直达该标签', async () => {
    const { documentStore, tabA, tabB } = await openNativePair()
    const notices = captureConflictNotices()
    desktopApi.saveFileDialog.mockResolvedValueOnce(saveSelection('B.mold', 0))
    await expect(documentService.saveAs()).resolves.toBe(false)
    mocks.requestUnsaved.mockResolvedValue('cancel')
    await expect(documentService.closeDocument(tabB)).resolves.toBe(false)
    expect(documentStore.tabOrder).toContain(tabB)
    await expect(documentService.activateDocument(tabA)).resolves.toBe(true)
    const writesBefore = desktopApi.writeBinaryFile.mock.calls.length

    await expect(documentService.activateOccupiedTarget(notices[0].target, notices[0].holderTabId)).resolves.toBe(true)

    expect(documentStore.activeTabId).toBe(tabB)
    expect(documentStore).toMatchObject({ documentName: 'B.mold', dirty: true })
    expect(desktopApi.writeBinaryFile).toHaveBeenCalledTimes(writesBefore)
  })
})
