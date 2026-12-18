let selected: { id: string; ownerTabId: string } | null = null

export function getSelectedEquipment(): { id: string; ownerTabId: string } | null {
  return selected
}

export function getSelectedEquipmentId(): string | null {
  return selected?.id ?? null
}

export function setSelectedEquipment(id: string | null, ownerTabId = ''): void {
  if (id === null) {
    if (selected === null) return
    selected = null
    window.dispatchEvent(new Event('moldesign:selection-change'))
    return
  }
  if (selected?.id === id && selected.ownerTabId === ownerTabId) return
  selected = { id, ownerTabId }
  window.dispatchEvent(new Event('moldesign:selection-change'))
}

export function subscribeToEquipmentSelection(listener: () => void): () => void {
  window.addEventListener('moldesign:selection-change', listener)
  return () => window.removeEventListener('moldesign:selection-change', listener)
}
