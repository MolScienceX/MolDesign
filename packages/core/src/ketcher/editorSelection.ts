import type { EntityRef } from './editorAdapter'

// upstream-assumption: A-02, A-03
export const STRUCT_SELECTION_KEYS = [
  'atoms', 'bonds', 'texts', 'rxnArrows', 'rxnPluses', 'simpleObjects', 'images',
  'multitailArrows', 'rgroupAttachmentPoints', 'enhancedFlags', 'frags',
] as const

export function normalizedSelection(selection: EntityRef | null | undefined): EntityRef {
  return Object.fromEntries(STRUCT_SELECTION_KEYS.map((key) => [
    key,
    Array.isArray(selection?.[key]) ? [...selection[key] as number[]] : [],
  ])) as unknown as EntityRef
}

export function findTextIdAtEvent(
  editor: {
    findItem?: (event: MouseEvent | PointerEvent, types: string[]) => { id: number } | null
    struct: () => { texts: Map<number, { position: { x: number; y: number } }> }
    render: unknown
  },
  event: MouseEvent | PointerEvent,
  pageToModel: (event: { clientX: number; clientY: number }, render: unknown) => { x: number; y: number },
  pixelsPerModelUnit = 40,
): number | null {
  const renderedText = typeof Element !== 'undefined' && event.target instanceof Element ? event.target.closest('text[data-text-id]') : null
  if (renderedText) {
    const id = Number(renderedText.getAttribute('data-text-id'))
    if (editor.struct().texts.has(id)) return id
  }
  const hit = editor.findItem?.(event, ['texts'])
  if (hit) return hit.id
  const point = pageToModel(event, editor.render)
  const radius = 8 / Math.max(1, pixelsPerModelUnit)
  let nearest: { id: number; distance: number } | null = null
  for (const [id, text] of editor.struct().texts) {
    const distance = Math.hypot(text.position.x - point.x, text.position.y - point.y)
    if (distance <= radius && (!nearest || distance < nearest.distance)) nearest = { id, distance }
  }
  return nearest?.id ?? null
}

export function findAtomIdAtEvent(
  editor: {
    findItem?: (event: MouseEvent | PointerEvent, types: string[]) => { id: number } | null
    struct: () => { atoms: Map<number, { pp: { x: number; y: number } }> }
    render: unknown
  },
  event: MouseEvent | PointerEvent,
  pageToModel: (event: { clientX: number; clientY: number }, render: unknown) => { x: number; y: number },
  pixelsPerModelUnit = 40,
): number | null {
  const hit = editor.findItem?.(event, ['atoms'])
  if (hit) return hit.id
  const point = pageToModel(event, editor.render)
  const radius = 10 / Math.max(1, pixelsPerModelUnit)
  let nearest: { id: number; distance: number } | null = null
  for (const [id, atom] of editor.struct().atoms) {
    const distance = Math.hypot(atom.pp.x - point.x, atom.pp.y - point.y)
    if (distance <= radius && (!nearest || distance < nearest.distance)) nearest = { id, distance }
  }
  return nearest?.id ?? null
}
