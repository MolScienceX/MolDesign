import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { initPlatform, type PlatformServices } from '../../packages/core/src/platform'
import { documentStore } from '../../packages/core/src/services/document/documentStore'
import { runDocumentHistory } from '../../packages/core/src/services/document/documentHistoryCoordinator'

const setDirty = vi.fn(async () => undefined)

function platform(): PlatformServices {
  const unused = async () => undefined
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
      writeFile: unused,
      writeBinaryFile: unused,
      onOpenWith: () => () => undefined,
    },
    store: {
      getStylePresets: async () => [],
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
      setRecentTemplates: async () => undefined,
      clearRecentFiles: unused,
    },
    clipboard: {
      readKetClipboard: async () => '',
      readTextClipboard: async () => '',
      writeTextClipboard: unused,
    },
    window: {
      setDirty,
      notifyReady: unused,
      writeDiagnostic: unused,
      windowControl: unused,
      onMenuAction: () => () => undefined,
    },
  }
}

describe('撤销/重做后的未保存状态', () => {
  beforeEach(() => {
    vi.stubGlobal('document', { title: '' })
    initPlatform(platform())
    documentStore.listeners.clear()
    documentStore.activeTabId = 'tab-1'
    documentStore.boundEditorTabId = 'tab-1'
    documentStore.history.clear()
    documentStore.bracketObjects = []
    documentStore.dirty = true
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('撤销回到保存时的历史深度即视为已保存，重做后再次变脏', () => {
    documentStore.history.record('brackets', '括号', [], [{ id: 'b1', kind: 'square', x1: 0, y1: 0, x2: 1, y2: 1 }])

    expect(runDocumentHistory('undo')).toBe(true)
    expect(documentStore.history.undoLength).toBe(0)
    expect(documentStore.dirty).toBe(false)
    expect(documentStore.bracketObjects).toEqual([])

    expect(runDocumentHistory('redo')).toBe(true)
    expect(documentStore.history.undoLength).toBe(1)
    expect(documentStore.dirty).toBe(true)
    expect(documentStore.bracketObjects).toHaveLength(1)
  })

  it('撤销到保存深度之前的操作仍然是未保存状态', () => {
    documentStore.history.record('brackets', '第一笔', [], [{ id: 'b1', kind: 'square', x1: 0, y1: 0, x2: 1, y2: 1 }])
    documentStore.history.markSaved()
    documentStore.history.record('brackets', '第二笔', [], [{ id: 'b2', kind: 'square', x1: 2, y1: 2, x2: 3, y2: 3 }])

    expect(runDocumentHistory('undo')).toBe(true)
    expect(documentStore.history.undoLength).toBe(1)
    expect(documentStore.dirty).toBe(false)

    expect(runDocumentHistory('undo')).toBe(true)
    expect(documentStore.history.undoLength).toBe(0)
    expect(documentStore.dirty).toBe(true)
  })

  it('撤销后产生的新分支与磁盘保存点不同', () => {
    documentStore.history.record('brackets', 'A', [], [])
    documentStore.history.markSaved()
    runDocumentHistory('undo')
    documentStore.history.record('brackets', 'B', [], [])
    documentStore.history.record('brackets', 'C', [], [])
    runDocumentHistory('undo')
    expect(documentStore.dirty).toBe(true)
  })

  it('切回快照时保留原文档独立的撤销栈', async () => {
    const { currentSnapshot, resetActiveDocument, restoreSnapshot } = await import('../../packages/core/src/services/document/documentStore')
    documentStore.history.record('brackets', 'A', [], [])
    const first = currentSnapshot()
    resetActiveDocument('tab-2')
    expect(documentStore.history.undoLength).toBe(0)
    restoreSnapshot(first)
    expect(runDocumentHistory('undo')).toBe(true)
  })
})
