export const DEFAULT_COMMAND_LAYOUT = [
  'file.import', 'file.save', 'edit.undo', 'edit.redo', 'edit.cut', 'group.copy', 'edit.paste',
  'tools.styles', 'structure.color', 'group.arrange', 'structure.layout', 'structure.aromatize',
  'structure.3d', 'structure.check', 'group.nmr', 'structure.compute', 'help.feedback',
] as const

export function normalizeCommandLayout(value: unknown): string[] {
  if (!Array.isArray(value)) return [...DEFAULT_COMMAND_LAYOUT]
  const ids: string[] = []
  for (const id of value) {
    if (typeof id !== 'string' || id.length === 0 || id.length > 120 || ids.includes(id)) continue
    ids.push(id)
    if (ids.length === 64) break
  }
  return ids
}

export function pinCommand(layout: string[], id: string, target?: string): string[] {
  if (target && (id === target || !layout.includes(target))) return layout
  const next = layout.filter((item) => item !== id)
  const index = target ? next.indexOf(target) : -1
  if (index < 0) next.push(id)
  else next.splice(index, 0, id)
  return normalizeCommandLayout(next)
}

export function unpinCommand(layout: string[], id: string): string[] {
  return layout.filter((item) => item !== id)
}

export function moveCommand(layout: string[], id: string, offset: -1 | 1): string[] {
  const index = layout.indexOf(id)
  const target = index + offset
  if (index < 0 || target < 0 || target >= layout.length) return [...layout]
  const next = [...layout]
  next.splice(index, 1)
  next.splice(target, 0, id)
  return next
}
