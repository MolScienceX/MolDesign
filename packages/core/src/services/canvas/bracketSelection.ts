let selectedBracketIds: string[] = []

export function setSelectedBrackets(ids: string[]): void {
  selectedBracketIds = [...new Set(ids)]
  window.dispatchEvent(new Event('moldesign:selection-change'))
}

export function getSelectedBrackets(): string[] {
  return [...selectedBracketIds]
}

export function clearSelectedBrackets(): void {
  if (selectedBracketIds.length > 0) setSelectedBrackets([])
}
