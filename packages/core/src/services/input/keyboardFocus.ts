export function isComposingKeyboardEvent(event: Pick<KeyboardEvent, 'isComposing' | 'keyCode'>): boolean {
  return event.isComposing || event.keyCode === 229
}

export function isTextEditingField(element: Element | null): boolean {
  if (!element || element.hasAttribute('data-cliparea')) return false
  return Boolean(element.closest('input, textarea, [contenteditable="true"]'))
}

export function hasModalDialog(root: ParentNode): boolean {
  return Boolean(root.querySelector('[role="dialog"][aria-modal="true"], dialog[open]'))
}

export function shouldBlockCanvasCommand(element: Element | null, root: ParentNode): boolean {
  return isTextEditingField(element) || hasModalDialog(root)
}
