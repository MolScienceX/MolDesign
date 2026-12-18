interface EquipmentSelection {
  ids: ReadonlySet<string>
  ownerTabId: string
}

let selected: EquipmentSelection | null = null

export function getSelectedEquipment(): EquipmentSelection | null {
  return selected
}

export function setSelectedEquipment(id: string | null, ownerTabId = ''): void {
  selectEquipmentSet(id ? [id] : [], ownerTabId)
}

export function selectEquipmentSet(ids: string[], ownerTabId: string): void {
  if (!ids.length && !selected) return
  if (selected?.ownerTabId === ownerTabId && selected.ids.size === ids.length && ids.every(id => selected?.ids.has(id))) return
  selected = ids.length ? { ids: new Set(ids), ownerTabId } : null
  window.dispatchEvent(new Event('moldesign:selection-change'))
}

export function subscribeToEquipmentSelection(listener: () => void): () => void {
  window.addEventListener('moldesign:selection-change', listener)
  return () => window.removeEventListener('moldesign:selection-change', listener)
}
