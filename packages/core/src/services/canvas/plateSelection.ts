let selectedId: string | null = null

export function getSelectedPlate(): string | null {
  return selectedId
}

export function setSelectedPlate(id: string | null): void {
  if (id === selectedId) return
  selectedId = id
  window.dispatchEvent(new Event('moldesign:selection-change'))
}

export function subscribeToPlateSelection(listener: () => void): () => void {
  window.addEventListener('moldesign:selection-change', listener)
  return () => window.removeEventListener('moldesign:selection-change', listener)
}
