import type { Ketcher } from 'ketcher-core'

// upstream-assumption: A-05
export function findBondIdAtEvent(editor: Ketcher['editor'], event: PointerEvent): number | null {
  const hit = (editor as unknown as { findItem: (event: PointerEvent, types: string[]) => { id: number } | null }).findItem(event, ['bonds'])
  return hit?.id ?? null
}

// upstream-assumption: A-05
export function findStructureItemAtEvent(editor: Ketcher['editor'], event: MouseEvent | PointerEvent): { kind: 'atom' | 'bond'; id: number } | null {
  const hit = (editor as unknown as { findItem: (event: MouseEvent | PointerEvent, types: string[]) => { map: string; id: number } | null }).findItem(event, ['atoms', 'bonds'])
  if (!hit) return null
  return { kind: hit.map === 'bonds' ? 'bond' : 'atom', id: hit.id }
}

export { findTextIdAtEvent } from './editorSelection'
