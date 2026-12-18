import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EditorAdapter } from '../../packages/core/src/ketcher/editorAdapter'
import { contextMenuGroups } from '../../packages/core/src/services/contextMenu/menuSchema'
import { editorService } from '../../packages/core/src/ketcher/editorService'
import type { Ketcher } from 'ketcher-core'

beforeEach(() => {
  vi.stubGlobal('window', {})
  vi.stubGlobal('document', { createElement: () => ({}) })
  vi.stubGlobal('requestAnimationFrame', () => 1)
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  editorService.init({
    editor: {
      options: () => ({}),
      selection: vi.fn(() => ({ atoms: [0, 1] })),
      subscribe: vi.fn(() => ({})),
      unsubscribe: vi.fn(),
    },
  } as unknown as Ketcher, {} as HTMLElement)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function benzeneAdapter(): EditorAdapter {
  const atoms = new Map(Array.from({ length: 6 }, (_, id) => [id, {}]))
  const bonds = new Map(Array.from({ length: 6 }, (_, id) => [id, {
    begin: id,
    end: (id + 1) % 6,
  }]))
  const ketcher = {
    editor: {
      subscribe: vi.fn(() => ({})),
      selection: vi.fn(() => ({ atoms: [0] })),
      struct: () => ({ atoms, bonds }),
    },
  } as unknown as Ketcher
  return new EditorAdapter(ketcher, document.createElement('div'))
}

describe('refinement services', () => {
  it('closes a ring through a different neighbor path', () => {
    expect(benzeneAdapter().ringSelection()).toEqual({
      atoms: [0, 1, 2, 3, 4, 5],
      bonds: [0, 1, 2, 3, 4, 5],
    })
  })

  it('keeps context menus short and context specific', () => {
    expect(contextMenuGroups({ kind: 'blank', inSelection: false }, true).flat()).toContainEqual(
      expect.objectContaining({ id: 'import' }),
    )
    expect(contextMenuGroups({ kind: 'atom', id: 0, inSelection: true }, true)[0]).toEqual([
      expect.objectContaining({ id: 'atomProps' }),
    ])
    expect(contextMenuGroups({ kind: 'text', id: 0, inSelection: true }, true).flat()).toContainEqual(
      expect.objectContaining({ id: 'editText' }),
    )
    expect(contextMenuGroups({ kind: 'blank', inSelection: false }, true).flat().some((entry) => entry.id === 'paste')).toBe(true)
    for (const kind of ['atom', 'bond', 'text'] as const) {
      const groups = contextMenuGroups({ kind, id: 0, inSelection: true }, true)
      expect(groups.every((group) => group.length <= 12)).toBe(true)
      expect(groups.flat().some((entry) => entry.id === 'clear')).toBe(false)
    }
  })

  it('uses the Chinese style dialog and merged copy menu', () => {
    const copyGroup = contextMenuGroups({ kind: 'atom', id: 0, inSelection: true }, true)
      .flat()
      .find((entry) => entry.id === 'copyChildren')
    expect(copyGroup?.children).toContainEqual(expect.objectContaining({ id: 'office' }))
    expect(copyGroup?.children).toContainEqual(expect.objectContaining({ id: 'png' }))
  })
})
