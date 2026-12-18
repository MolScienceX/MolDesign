import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  undo: vi.fn(),
  redo: vi.fn(),
  structureUndoDepth: vi.fn(),
  structureRedoDepth: vi.fn(),
  struct: vi.fn(),
  selection: vi.fn(),
  restoreProjectedAtomPositions: vi.fn(),
  setDirty: vi.fn(async () => undefined),
}))

vi.mock('../../packages/core/src/ketcher/editorService', () => ({
  editorService: {
    undo: mocks.undo,
    redo: mocks.redo,
    structureUndoDepth: mocks.structureUndoDepth,
    structureRedoDepth: mocks.structureRedoDepth,
    restoreProjectedAtomPositions: mocks.restoreProjectedAtomPositions,
    get: () => ({ editor: { undo: mocks.undo, redo: mocks.redo, struct: mocks.struct, selection: mocks.selection } }),
  },
}))

vi.mock('../../packages/core/src/platform', () => ({
  getPlatform: () => ({ window: { setDirty: mocks.setDirty } }),
}))

import { subscribeShellEvent } from '../../packages/core/src/services/commands/shellEvents'
import { documentStore } from '../../packages/core/src/services/document/documentStore'
import { runDocumentHistory } from '../../packages/core/src/services/document/documentHistoryCoordinator'

describe('结构撤销深度协调', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('document', { title: '' })
    documentStore.listeners.clear()
    documentStore.snapshots.clear()
    documentStore.activeTabId = 'tab-1'
    documentStore.boundEditorTabId = 'tab-1'
    documentStore.history.clear()
    documentStore.dirty = true
    documentStore.performingHistory = false
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('Ketcher 撤销深度为 0 时清空不可达历史并提示，不调用引擎撤销', () => {
    documentStore.history.record('structure', '结构编辑')
    mocks.structureUndoDepth.mockReturnValue(0)
    const messages: Array<string | undefined> = []
    const unsubscribe = subscribeShellEvent('history:status', (payload) => messages.push(payload.message))

    try {
      expect(runDocumentHistory('undo')).toBe(false)
      expect(mocks.undo).not.toHaveBeenCalled()
      expect(documentStore.history.undoLength).toBe(0)
      expect(documentStore.dirty).toBe(true)
      expect(messages).toContain('已到撤销上限，更早的修改无法撤销')
    } finally {
      unsubscribe()
    }
  })

  it('结构项之下还有呈现项时到达上限会清空整个撤销栈', () => {
    documentStore.history.record('presentation', '更早的呈现', { atoms: {} }, { atoms: { 0: 'red' } })
    documentStore.history.record('structure', '结构编辑')
    mocks.structureUndoDepth.mockReturnValue(0)

    expect(documentStore.history.undoLength).toBe(2)
    expect(runDocumentHistory('undo')).toBe(false)
    expect(mocks.undo).not.toHaveBeenCalled()
    expect(documentStore.history.undoLength).toBe(0)
    expect(documentStore.history.peekUndo()).toBeUndefined()
  })

  it('引擎复合排布撤销深度为 0 时提示并不取出历史', () => {
    documentStore.history.record('composite', '排列对象', { brackets: [], engine: true }, { brackets: [], engine: true })
    mocks.structureUndoDepth.mockReturnValue(0)
    const messages: Array<string | undefined> = []
    const unsubscribe = subscribeShellEvent('history:status', (payload) => messages.push(payload.message))

    try {
      expect(runDocumentHistory('undo')).toBe(false)
      expect(mocks.undo).not.toHaveBeenCalled()
      expect(documentStore.history.undoLength).toBe(0)
      expect(messages).toContain('已到撤销上限，更早的修改无法撤销')
    } finally {
      unsubscribe()
    }
  })

  it('引擎复合排布重做深度为 0 时清理不可达重做并提示', () => {
    documentStore.history.record('composite', '排列对象', { brackets: [], engine: true }, { brackets: [], engine: true })
    const entry = documentStore.history.takeUndo()!
    documentStore.history.completeUndo(entry)
    mocks.structureRedoDepth.mockReturnValue(0)
    const messages: Array<string | undefined> = []
    const unsubscribe = subscribeShellEvent('history:status', (payload) => messages.push(payload.message))

    try {
      expect(runDocumentHistory('redo')).toBe(false)
      expect(mocks.redo).not.toHaveBeenCalled()
      expect(documentStore.history.redoLength).toBe(0)
      expect(messages[0]).toContain('重做')
    } finally {
      unsubscribe()
    }
  })

  it('引擎深度为 0 时纯括号排布仍可独立撤销', () => {
    const bracket = { id: 'b1', kind: 'square', x1: 1, y1: 2, x2: 3, y2: 4 }
    documentStore.history.record('composite', '排列对象', { brackets: [bracket], engine: false }, { brackets: [], engine: false })
    mocks.structureUndoDepth.mockReturnValue(0)

    expect(runDocumentHistory('undo')).toBe(true)
    expect(mocks.undo).not.toHaveBeenCalled()
    expect(documentStore.bracketObjects).toEqual([bracket])
  })

  it('引擎深度为 0 时旧结构快照排布仍可独立撤销', () => {
    const restored = {}
    const snapshot = { clone: () => restored }
    documentStore.history.record('composite', '排列对象', { struct: snapshot, brackets: [] }, { struct: snapshot, brackets: [] })
    mocks.structureUndoDepth.mockReturnValue(0)

    expect(runDocumentHistory('undo')).toBe(true)
    expect(mocks.undo).not.toHaveBeenCalled()
    expect(mocks.struct).toHaveBeenCalledWith(restored, false)
  })

  it('透视历史只回放本次原子坐标和原选区，不替换整份结构', () => {
    const before = [{ id: 1, x: 2, y: 3 }, { id: 3, x: 4, y: 5 }]
    const after = [{ id: 1, x: 6, y: 7 }, { id: 3, x: 8, y: 9 }]
    documentStore.history.record('composite', '结构透视',
      { projection: before, brackets: [], selection: { atoms: [1, 3] } },
      { projection: after, brackets: [], selection: { atoms: [1, 3] } })

    expect(runDocumentHistory('undo')).toBe(true)
    expect(mocks.restoreProjectedAtomPositions).toHaveBeenCalledExactlyOnceWith(before)
    expect(mocks.struct).not.toHaveBeenCalled()
    expect(mocks.selection).toHaveBeenCalledExactlyOnceWith({ atoms: [1, 3] })

    expect(runDocumentHistory('redo')).toBe(true)
    expect(mocks.restoreProjectedAtomPositions).toHaveBeenCalledTimes(2)
    expect(mocks.restoreProjectedAtomPositions).toHaveBeenLastCalledWith(after)
    expect(mocks.struct).not.toHaveBeenCalled()
    expect(mocks.selection).toHaveBeenCalledTimes(2)
  })
})
