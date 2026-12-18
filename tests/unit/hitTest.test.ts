import { describe, expect, it } from 'vitest'
import type { Ketcher } from '../../packages/core/src/ketcher'
import { findStructureItemAtEvent } from '../../packages/core/src/ketcher/hitTest'

function editorReturning(hit: { map: string; id: number } | null) {
  const requested: string[][] = []
  const editor = { findItem: (_event: unknown, maps: string[]) => { requested.push(maps); return hit } } as unknown as Ketcher['editor']
  return { editor, requested }
}

const event = { clientX: 10, clientY: 20 } as MouseEvent

describe('findStructureItemAtEvent', () => {
  it('returns the bond when the engine resolves the point to a bond', () => {
    const { editor, requested } = editorReturning({ map: 'bonds', id: 4 })
    expect(findStructureItemAtEvent(editor, event)).toEqual({ kind: 'bond', id: 4 })
    expect(requested).toEqual([['atoms', 'bonds']])
  })

  it('returns the atom when the engine resolves the point to an atom', () => {
    const { editor } = editorReturning({ map: 'atoms', id: 2 })
    expect(findStructureItemAtEvent(editor, event)).toEqual({ kind: 'atom', id: 2 })
  })

  it('returns null when nothing is within reach', () => {
    const { editor } = editorReturning(null)
    expect(findStructureItemAtEvent(editor, event)).toBeNull()
  })
})
