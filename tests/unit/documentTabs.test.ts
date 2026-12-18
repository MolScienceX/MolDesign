import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { initPlatform, type PlatformServices } from '../../packages/core/src/platform'
import { activateDocument, registerEditor } from '../../packages/core/src/services/document/documentTabs'
import { currentSnapshot, documentStore } from '../../packages/core/src/services/document/documentStore'
import { saveDocument } from '../../packages/core/src/services/document/documentPersistence'
import { editorService } from '../../packages/core/src/ketcher/editorService'

const setDirty = vi.fn(async () => undefined)
const writeFile = vi.fn(async () => undefined)
const writeBinaryFile = vi.fn(async () => undefined)

function platform(): PlatformServices {
  return {
    capabilities: {
      fileSystem: true,
      nativeDialogs: true,
      officeStaticCopy: false,
      officeOle: false,
      recentFiles: false,
      windowControls: false,
      diagnosticIpc: false,
    },
    dialogs: {
      openFileDialog: async () => null,
      saveFileDialog: async () => null,
    },
    files: {
      readFile: async () => '',
      readBinaryFile: async () => '',
      writeFile,
      writeBinaryFile,
      onOpenWith: () => () => undefined,
    },
    store: {
      getStylePresets: async () => [],
      setStylePresets: async () => undefined,
      getPanelPosition: async () => null,
      setPanelPosition: async () => undefined,
      getGridEnabled: async () => false,
      setGridEnabled: async () => undefined,
      getUserTemplates: async () => [],
      saveUserTemplate: async () => ({ id: 'x', name: 'x', content: 'x', created: '2026-01-01T00:00:00.000Z' }),
      deleteUserTemplate: async () => undefined,
      getRecentFiles: async () => [],
      getRecentTemplates: async () => [],
      setRecentTemplates: async () => undefined,
      clearRecentFiles: async () => undefined,
    },
    clipboard: {
      readKetClipboard: async () => '',
      readTextClipboard: async () => '',
      writeTextClipboard: async () => undefined,
    },
    window: {
      setDirty,
      notifyReady: async () => undefined,
      writeDiagnostic: async () => undefined,
      windowControl: async () => undefined,
      onMenuAction: () => () => undefined,
    },
  }
}

describe('编辑器-标签绑定不变量', () => {
  beforeEach(() => {
    vi.stubGlobal('document', { title: '' })
    initPlatform(platform())
    documentStore.listeners.clear()
    documentStore.snapshots.clear()
    for (const { tabId } of documentStore.editorSessions.list()) documentStore.editorSessions.dispose(tabId)
    documentStore.tabOrder = ['tab-1', 'tab-2']
    documentStore.activeTabId = 'tab-1'
    documentStore.boundEditorTabId = 'tab-1'
    documentStore.busy = false
    documentStore.filePath = null
    documentStore.dirty = false
    documentStore.oleSessionId = null
    documentStore.errorHandler = vi.fn()
    setDirty.mockClear()
    writeFile.mockClear()
    writeBinaryFile.mockClear()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('缺少编辑器实例的标签拒绝切换，且不换快照', async () => {
    const activated = await activateDocument('tab-2')

    expect(activated).toBe(false)
    expect(documentStore.errorHandler).toHaveBeenCalledWith('标签编辑器未就绪，无法切换。')
    expect(documentStore.activeTabId).toBe('tab-1')
    expect(documentStore.snapshots.has('tab-1')).toBe(false)
    expect(documentStore.boundEditorTabId).toBe('tab-1')
  })

  it('绑定错位时保存直接中止，不写任何文件', async () => {
    documentStore.boundEditorTabId = 'tab-2'

    await expect(saveDocument()).rejects.toThrow('编辑器绑定状态异常')
    expect(writeFile).not.toHaveBeenCalled()
    expect(writeBinaryFile).not.toHaveBeenCalled()
  })

  it('已关闭标签的迟到 onInit 不注册或绑定实例', () => {
    documentStore.tabOrder = ['tab-1']
    documentStore.activeTabId = 'tab-1'
    documentStore.boundEditorTabId = 'tab-1'

    registerEditor('tab-2', {} as never, {} as never)

    expect(documentStore.editorSessions.get('tab-2')).toBeUndefined()
    expect(documentStore.boundEditorTabId).toBe('tab-1')
  })
  it('切换标签不改变 gridEnabled', async () => {
    const fakeEditor = { ketcher: {} as never, container: {} as HTMLElement }
    documentStore.editorSessions.mount('tab-1', fakeEditor)
    documentStore.editorSessions.mount('tab-2', fakeEditor)
    vi.spyOn(editorService, 'init').mockImplementation(() => undefined)
    vi.spyOn(editorService, 'getHighlights').mockReturnValue([])
    vi.spyOn(editorService, 'applyOptions').mockImplementation(() => undefined)
    vi.spyOn(editorService, 'applyColorOverrides').mockImplementation(() => undefined)
    vi.spyOn(editorService, 'setHighlights').mockImplementation(() => undefined)

    documentStore.gridEnabled = true
    documentStore.snapshots.set('tab-2', { ...currentSnapshot(), id: 'tab-2' })

    expect(await activateDocument('tab-2')).toBe(true)
    documentStore.gridEnabled = false
    expect(await activateDocument('tab-1')).toBe(true)
    expect(documentStore.gridEnabled).toBe(false)
  })
})
