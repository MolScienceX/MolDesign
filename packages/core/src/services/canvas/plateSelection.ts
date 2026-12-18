interface PlateSelection {
  ids: ReadonlySet<string>
  ownerTabId: string
}

let selected: PlateSelection | null = null

export function getSelectedPlates(): PlateSelection | null {
  return selected
}

export function setSelectedPlate(id: string | null, ownerTabId = ''): void {
  selectPlateSet(id ? [id] : [], ownerTabId)
}

export function selectPlateSet(ids: string[], ownerTabId: string): void {
  if (!ids.length && !selected) return
  if (selected?.ownerTabId === ownerTabId && selected.ids.size === ids.length && ids.every(id => selected?.ids.has(id))) return
  selected = ids.length ? { ids: new Set(ids), ownerTabId } : null
  window.dispatchEvent(new Event('moldesign:selection-change'))
}

export function subscribeToPlateSelection(listener: () => void): () => void {
  window.addEventListener('moldesign:selection-change', listener)
  return () => window.removeEventListener('moldesign:selection-change', listener)
}
