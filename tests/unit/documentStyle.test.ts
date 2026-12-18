import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ACS_STYLE_DEFAULT_SETTINGS } from '../../packages/core/src/ketcher'
import { editorService } from '../../packages/core/src/ketcher/editorService'
import { initPlatform, type PlatformServices } from '../../packages/core/src/platform'
import { applyDocumentPresentation, defaultDocumentStyle, setDocumentStyle } from '../../packages/core/src/services/document/documentPresentation'
import { documentStore, resetActiveDocument } from '../../packages/core/src/services/document/documentStore'
import {
  ACS_1996_DOCUMENT_STYLE, DEFAULT_DOCUMENT_BOND_LENGTH, DOCUMENT_STYLE_KEYS, LEGACY_DOCUMENT_STYLE,
  builtInDocumentStyle, pickDocumentStyle, type DocumentStyle, type StylePreset,
} from '../../shared/preferences'

const userDefault: DocumentStyle = {
  bondLength: 30, bondLengthUnit: 'px', bondThickness: 3, bondThicknessUnit: 'px', bondSpacing: 22,
  fontsz: 16, fontszUnit: 'px', fontszsub: 12, fontszsubUnit: 'px', aromaticCircle: false,
}

/** 设置页保存用户默认时带上的引擎派生值：不属于样式，必须被丢弃。 */
const engineDerived = {
  microModeScale: 19, zoom: 1.5, lineWidth: 0.95, bondSpace: 3.42, stereoBond: 3, fontszInPx: 13,
  bondThicknessInPx: 1, lineattr: { stroke: '#000', 'stroke-width': 1 }, offset: { x: 0, y: 0, z: 0 },
}

function platform(getStylePresets: () => Promise<StylePreset[]>): PlatformServices {
  const unused = async () => undefined
  return {
    capabilities: { fileSystem: true, nativeDialogs: true, officeStaticCopy: false, officeOle: false, recentFiles: false, windowControls: false, diagnosticIpc: false },
    dialogs: { openFileDialog: async () => null, saveFileDialog: async () => null },
    files: { readFile: async () => '', readBinaryFile: async () => '', writeFile: unused, writeBinaryFile: unused, onOpenWith: () => () => undefined },
    store: {
      getStylePresets,
      setStylePresets: unused,
      getPanelPosition: async () => null,
      setPanelPosition: unused,
      getGridEnabled: async () => false,
      setGridEnabled: unused,
      getUserTemplates: async () => [],
      saveUserTemplate: async () => ({ id: 'x', name: 'x', content: 'x', created: '2026-01-01T00:00:00.000Z' }),
      deleteUserTemplate: unused,
      getRecentFiles: async () => [],
      getRecentTemplates: async () => [],
      setRecentTemplates: unused,
      clearRecentFiles: unused,
    },
    clipboard: { readKetClipboard: async () => '', readTextClipboard: async () => '', writeTextClipboard: unused },
    window: { setDirty: unused, notifyReady: unused, writeDiagnostic: unused, windowControl: unused, onMenuAction: () => () => undefined },
  }
}

const withDefault = async (): Promise<StylePreset[]> => [
  { id: 'user-1', name: '另一个预设', style: { bondLength: 99, bondLengthUnit: 'px' } },
  { id: 'default', name: '默认', style: { ...userDefault, ...engineDerived } },
]

describe('图稿样式常量', () => {
  it('ACS 1996 的取值与 ACS 绘图指南一致', () => {
    expect(ACS_1996_DOCUMENT_STYLE).toMatchObject({
      bondLength: 14.4, bondLengthUnit: 'pt',
      bondThickness: 0.6, bondThicknessUnit: 'pt',
      stereoBondWidth: 2, stereoBondWidthUnit: 'pt',
      bondSpacing: 18,
      hashSpacing: 2.5, hashSpacingUnit: 'pt',
      reactionComponentMarginSize: 1.6, reactionComponentMarginSizeUnit: 'pt',
      font: '30px Arial', fontsz: 10, fontszUnit: 'pt',
    })
  })

  it('ACS 1996 与引擎内置的 ACS 预设逐项相同', () => {
    expect(ACS_1996_DOCUMENT_STYLE).toEqual({ ...ACS_STYLE_DEFAULT_SETTINGS, preset: 'acs-1996' })
    expect(pickDocumentStyle({ ...ACS_1996_DOCUMENT_STYLE, bondLength: 30.5 }).preset).toBe('acs-1996')
    expect(pickDocumentStyle({ ...ACS_STYLE_DEFAULT_SETTINGS }).preset).toBeUndefined()
  })

  it('每个 ACS 键都是图稿样式键，保存后能读回', () => {
    expect(Object.keys(ACS_1996_DOCUMENT_STYLE).filter((key) => !(DOCUMENT_STYLE_KEYS as readonly string[]).includes(key))).toEqual([])
  })

  it('旧稿回退覆盖全部样式键，键长保持 40 px', () => {
    expect(Object.keys(LEGACY_DOCUMENT_STYLE).sort()).toEqual([...DOCUMENT_STYLE_KEYS].sort())
    expect(LEGACY_DOCUMENT_STYLE).toMatchObject(DEFAULT_DOCUMENT_BOND_LENGTH)
    expect(DEFAULT_DOCUMENT_BOND_LENGTH).toEqual({ bondLength: 40, bondLengthUnit: 'px' })
  })

  it('内置的新稿样式是 ACS 1996，不显示立体标志', () => {
    expect(builtInDocumentStyle()).toEqual({ showStereoFlags: false, ...ACS_1996_DOCUMENT_STYLE })
  })

  it('只保留样式键，丢弃引擎派生值和未定义的项', () => {
    expect(pickDocumentStyle({ ...userDefault, ...engineDerived, showCharge: undefined })).toEqual(userDefault)
    expect(pickDocumentStyle(undefined)).toEqual({})
  })
})

describe('新图稿的默认样式', () => {
  afterEach(() => {
    documentStore.newDocumentStyle = builtInDocumentStyle()
  })

  it('没有用户默认时是 ACS 1996', async () => {
    initPlatform(platform(async () => [{ id: 'user-1', name: '另一个预设', style: { bondLength: 99, bondLengthUnit: 'px' } }]))
    expect(await defaultDocumentStyle()).toEqual(builtInDocumentStyle())
    expect(documentStore.newDocumentStyle).toEqual(builtInDocumentStyle())
  })

  it('有用户默认时优先采用，并丢弃随它保存的引擎派生值', async () => {
    initPlatform(platform(withDefault))
    const style = await defaultDocumentStyle()
    expect(style).toEqual({ showStereoFlags: false, ...userDefault })
    expect(documentStore.newDocumentStyle).toEqual(style)
  })

  it('用户默认里的立体标志设置保持不变', async () => {
    initPlatform(platform(async () => [{ id: 'default', name: '默认', style: { ...userDefault, showStereoFlags: true } }]))
    expect((await defaultDocumentStyle()).showStereoFlags).toBe(true)
  })

  it('读不到偏好时按没有用户默认处理', async () => {
    initPlatform(platform(async () => { throw new Error('偏好不可用') }))
    expect(await defaultDocumentStyle()).toEqual(builtInDocumentStyle())
  })

  it('重置为空白图稿时使用最近读到的默认样式的副本', async () => {
    initPlatform(platform(withDefault))
    await defaultDocumentStyle()
    resetActiveDocument('tab-style')
    expect(documentStore.documentStyle).toEqual({ showStereoFlags: false, ...userDefault })
    expect(documentStore.documentStyle).not.toBe(documentStore.newDocumentStyle)
  })
})

describe('把图稿样式交给画布', () => {
  const applyOptions = vi.spyOn(editorService, 'applyOptions')

  beforeEach(() => {
    vi.stubGlobal('document', { title: '' })
    initPlatform(platform(async () => []))
    applyOptions.mockReset().mockImplementation(() => undefined)
    vi.spyOn(editorService, 'applyColorOverrides').mockImplementation(() => undefined)
    vi.spyOn(editorService, 'setHighlights').mockImplementation(() => undefined)
    documentStore.suppressChanges = 0
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('没有样式字段的旧稿按兼容回退的全部取值显示', () => {
    documentStore.documentStyle = { showStereoFlags: false }
    applyDocumentPresentation()
    expect(applyOptions).toHaveBeenCalledWith(LEGACY_DOCUMENT_STYLE)
  })

  it('只存了部分字段的旧稿保留已存值，其余用兼容回退', () => {
    documentStore.documentStyle = { bondThickness: 3, bondThicknessUnit: 'px', fontsz: 18 }
    applyDocumentPresentation()
    expect(applyOptions).toHaveBeenCalledWith({ ...LEGACY_DOCUMENT_STYLE, bondThickness: 3, bondThicknessUnit: 'px', fontsz: 18 })
  })

  it('新稿的 ACS 1996 覆盖回退值，每个样式键都有明确取值', () => {
    documentStore.documentStyle = builtInDocumentStyle()
    applyDocumentPresentation()
    const patch = applyOptions.mock.calls[0][0]
    expect(patch).toEqual({ ...LEGACY_DOCUMENT_STYLE, ...ACS_1996_DOCUMENT_STYLE, showStereoFlags: false })
    expect(Object.keys(patch).sort()).toEqual([...DOCUMENT_STYLE_KEYS].sort())
  })

  it('图稿样式里混入的引擎派生值不交给画布', () => {
    documentStore.documentStyle = { ...userDefault, ...engineDerived }
    applyDocumentPresentation()
    expect(applyOptions).toHaveBeenCalledWith({ ...LEGACY_DOCUMENT_STYLE, ...userDefault })
  })

  it('应用设置时只把样式键记入图稿并标记修改', () => {
    documentStore.dirty = false
    setDocumentStyle({ ...userDefault, ...engineDerived })
    expect(documentStore.documentStyle).toEqual(userDefault)
    expect(documentStore.dirty).toBe(true)
    documentStore.dirty = false
  })
})

describe('启动时的第一份空稿', () => {
  async function freshModules(getStylePresets: () => Promise<StylePreset[]>) {
    vi.resetModules()
    const platformModule = await import('../../packages/core/src/platform')
    platformModule.initPlatform(platform(getStylePresets))
    const store = (await import('../../packages/core/src/services/document/documentStore')).documentStore
    const presentation = await import('../../packages/core/src/services/document/documentPresentation')
    const service = (await import('../../packages/core/src/ketcher/editorService')).editorService
    const apply = vi.spyOn(service, 'applyOptions').mockImplementation(() => undefined)
    vi.spyOn(service, 'applyColorOverrides').mockImplementation(() => undefined)
    vi.spyOn(service, 'setHighlights').mockImplementation(() => undefined)
    return { store, presentation, apply }
  }

  it('没有用户默认时就是 ACS 1996', async () => {
    const { store, presentation } = await freshModules(async () => [])
    expect(store.documentStyle).toEqual(builtInDocumentStyle())
    await presentation.adoptDefaultStyleForStartupDocument()
    expect(store.documentStyle).toEqual(builtInDocumentStyle())
  })

  it('读到用户默认后改用它，编辑器已就绪时立即交给画布', async () => {
    const { store, presentation, apply } = await freshModules(withDefault)
    store.boundEditorTabId = store.activeTabId
    await presentation.adoptDefaultStyleForStartupDocument()
    expect(store.documentStyle).toEqual({ showStereoFlags: false, ...userDefault })
    expect(apply).toHaveBeenCalledWith({ ...LEGACY_DOCUMENT_STYLE, ...userDefault })
  })

  it('编辑器未就绪时只记入图稿，等注册编辑器时再交给画布', async () => {
    const { store, presentation, apply } = await freshModules(withDefault)
    await presentation.adoptDefaultStyleForStartupDocument()
    expect(store.documentStyle).toEqual({ showStereoFlags: false, ...userDefault })
    expect(apply).not.toHaveBeenCalled()
  })

  it('读取期间已换成别的图稿时不覆盖它的样式', async () => {
    let release: (presets: StylePreset[]) => void = () => undefined
    const { store, presentation, apply } = await freshModules(() => new Promise((resolve) => { release = resolve }))
    store.boundEditorTabId = store.activeTabId
    const adopting = presentation.adoptDefaultStyleForStartupDocument()
    const opened = { bondLength: 55, bondLengthUnit: 'px' as const }
    store.documentStyle = opened
    release(await withDefault())
    await adopting
    expect(store.documentStyle).toBe(opened)
    expect(apply).not.toHaveBeenCalled()
  })

  it('再次调用不会改写已经换过样式的图稿', async () => {
    const { store, presentation } = await freshModules(withDefault)
    await presentation.adoptDefaultStyleForStartupDocument()
    const applied = { bondLength: 55, bondLengthUnit: 'px' as const }
    store.documentStyle = applied
    await presentation.adoptDefaultStyleForStartupDocument()
    expect(store.documentStyle).toBe(applied)
  })
})
