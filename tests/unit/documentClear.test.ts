import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Atom, Struct, Vec2 } from 'ketcher-core'

const mocks = vi.hoisted(() => ({
  struct: vi.fn(),
  emptyStruct: vi.fn(),
  getHighlights: vi.fn((): unknown[] => []),
  applyColorOverrides: vi.fn(),
  setHighlights: vi.fn(),
  setDirty: vi.fn(async () => undefined),
}))

vi.mock('../../packages/core/src/ketcher/editorService', () => ({
  editorService: {
    get: () => ({ editor: { struct: mocks.struct } }),
    emptyStruct: mocks.emptyStruct,
    getHighlights: mocks.getHighlights,
    applyColorOverrides: mocks.applyColorOverrides,
    setHighlights: mocks.setHighlights,
  },
}))

vi.mock('ketcher-core', () => {
  class FakePool<T> {
    private items = new Map<number, T>()
    private nextId = 0
    add(item: T): number { const id = this.nextId++; this.items.set(id, item); return id }
    values(): IterableIterator<T> { return this.items.values() }
  }
  class FakeStruct {
    atoms = new FakePool<{ label: string }>()
    isBlank(): boolean { return [...this.atoms.values()].length === 0 }
    clone(): FakeStruct {
      const copy = new FakeStruct()
      for (const atom of this.atoms.values()) copy.atoms.add({ ...atom })
      return copy
    }
  }
  return {
    Struct: FakeStruct,
    Atom: class {
      label: string
      constructor(params: { label: string }) { this.label = params.label }
    },
    Vec2: class {},
  }
})

vi.mock('../../packages/core/src/platform', () => ({
  getPlatform: () => ({ window: { setDirty: mocks.setDirty } }),
}))

import { clearCanvas } from '../../packages/core/src/services/document/documentClear'
import { runDocumentHistory } from '../../packages/core/src/services/document/documentHistoryCoordinator'
import { documentStore } from '../../packages/core/src/services/document/documentStore'
import { emptyColorOverrides } from '../../packages/core/src/services/document/documentPresentation'
import type { BracketObject } from '../../packages/core/src/services/document/graphics'
import { pathReference } from '../../packages/core/src/platform/documents'
import type { MoldPluginData } from '../../packages/core/src/services/document/mold/pluginData'

const savedRef = pathReference('C:\\docs\\a.mold')
const pluginSample: MoldPluginData[] = [{
  descriptor: { id: 'demo', schemaVersion: 1, members: ['plugins/demo/data.bin'] },
  files: { 'plugins/demo/data.bin': new Uint8Array([1, 2, 3]) },
}]

/** CCO：两个碳一个氧，与 E2E 用例同形。 */
function ccoStruct(): Struct {
  const struct = mocks.emptyStruct() as Struct
  struct.atoms.add(new Atom({ label: 'C' }))
  struct.atoms.add(new Atom({ label: 'C' }))
  struct.atoms.add(new Atom({ label: 'O' }))
  return struct
}

function bracket(id: string): BracketObject {
  return { id, kind: 'square', x1: 0, y1: 0, x2: 2, y2: 2 }
}

function atomLabels(struct: Struct): string[] {
  return [...struct.atoms.values()].map((atom) => atom.label)
}

describe('清空画布（可撤销编辑）', () => {
  let current: Struct

  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('document', { title: '' })
    documentStore.listeners.clear()
    documentStore.snapshots.clear()
    documentStore.activeTabId = 'tab-1'
    documentStore.boundEditorTabId = 'tab-1'
    documentStore.history.clear()
    documentStore.dirty = false
    documentStore.performingHistory = false
    documentStore.bracketObjects = []
    documentStore.colorOverrides = emptyColorOverrides()
    documentStore.highlightData = []
    documentStore.documentRef = savedRef
    documentStore.documentId = 'doc-1'
    documentStore.filePath = 'C:\\docs\\a.mold'
    documentStore.documentName = 'a.mold'
    mocks.emptyStruct.mockImplementation(() => new Struct())
    current = new Struct()
    mocks.struct.mockImplementation((next?: Struct) => {
      if (next) current = next
      return current
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('画布为空时返回 false 且不记历史', () => {
    expect(clearCanvas()).toBe(false)
    expect(documentStore.history.undoLength).toBe(0)
    expect(documentStore.dirty).toBe(false)
  })

  it('只有括号时也执行清空并记录一条复合项', () => {
    documentStore.bracketObjects = [bracket('b1')]
    expect(clearCanvas()).toBe(true)
    expect(documentStore.bracketObjects).toEqual([])
    expect(documentStore.history.undoLength).toBe(1)
    expect(documentStore.history.peekUndo()?.kind).toBe('composite')
  })

  it('有内容时记录一条 composite 项，文件关联与文档身份不变，dirty 为 true', () => {
    current = ccoStruct()
    documentStore.bracketObjects = [bracket('b1')]
    documentStore.colorOverrides = { mol: 'mol0', atoms: { 2: '#FF0000' }, bonds: {}, bondWidths: {} }
    documentStore.history.markSaved()

    expect(clearCanvas()).toBe(true)
    expect(current.isBlank()).toBe(true)
    expect(documentStore.bracketObjects).toEqual([])
    expect(documentStore.colorOverrides).toEqual(emptyColorOverrides())
    expect(documentStore.history.undoLength).toBe(1)
    const entry = documentStore.history.peekUndo()
    expect(entry?.kind).toBe('composite')
    expect(entry?.description).toBe('清空画布')
    expect(documentStore.documentRef).toEqual(savedRef)
    expect(documentStore.documentId).toBe('doc-1')
    expect(documentStore.filePath).toBe('C:\\docs\\a.mold')
    expect(documentStore.documentName).toBe('a.mold')
    expect(documentStore.dirty).toBe(true)
  })

  it('协调器撤销后结构、括号、颜色恢复，重做后再次为空', () => {
    current = ccoStruct()
    documentStore.bracketObjects = [bracket('b1')]
    documentStore.colorOverrides = { mol: 'mol0', atoms: { 2: '#FF0000' }, bonds: {}, bondWidths: {} }
    clearCanvas()

    expect(runDocumentHistory('undo')).toBe(true)
    expect(atomLabels(current)).toEqual(['C', 'C', 'O'])
    expect(documentStore.bracketObjects).toEqual([bracket('b1')])
    expect(documentStore.colorOverrides.atoms[2]).toBe('#FF0000')
    expect(mocks.applyColorOverrides).toHaveBeenLastCalledWith(expect.objectContaining({ atoms: { 2: '#FF0000' } }))

    expect(runDocumentHistory('redo')).toBe(true)
    expect(current.isBlank()).toBe(true)
    expect(documentStore.bracketObjects).toEqual([])
    expect(documentStore.colorOverrides).toEqual(emptyColorOverrides())
    expect(documentStore.documentId).toBe('doc-1')
    expect(documentStore.documentRef).toEqual(savedRef)
  })

  it('清空不改动文档样式与插件数据', () => {
    current = ccoStruct()
    documentStore.documentStyle = { showStereoFlags: true }
    documentStore.pluginData = pluginSample
    clearCanvas()
    expect(documentStore.documentStyle).toEqual({ showStereoFlags: true })
    expect(documentStore.pluginData).toEqual(pluginSample)
  })
})
