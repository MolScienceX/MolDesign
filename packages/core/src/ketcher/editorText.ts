export interface TextFormatState {
  bold: boolean
  italic: boolean
  underline: boolean
  subscript: boolean
  superscript: boolean
}

const emptyFormat = (): TextFormatState => ({ bold: false, italic: false, underline: false, subscript: false, superscript: false })

function nodeElement(node: Node | null): HTMLElement | null {
  return node instanceof HTMLElement ? node : node?.parentElement ?? null
}

function formatAt(node: Node | null, root: HTMLElement): TextFormatState {
  const state = emptyFormat()
  let element = nodeElement(node)
  while (element && root.contains(element)) {
    state.bold ||= ['B', 'STRONG'].includes(element.tagName) || element.style.fontWeight === 'bold' || Number(element.style.fontWeight) >= 600
    state.italic ||= ['I', 'EM'].includes(element.tagName) || element.style.fontStyle === 'italic'
    state.underline ||= element.tagName === 'U' || element.style.textDecoration.includes('underline')
    state.subscript ||= element.tagName === 'SUB'
    state.superscript ||= element.tagName === 'SUP'
    element = element.parentElement
  }
  if (state.subscript && state.superscript) {
    const nested = nodeElement(node)?.closest('sub,sup')
    state.subscript = nested?.tagName === 'SUB'
    state.superscript = nested?.tagName === 'SUP'
  }
  return state
}

function boundaryNode(range: Range): Node | null {
  const { startContainer, startOffset } = range
  if (startContainer.nodeType === Node.TEXT_NODE) return startContainer
  return startContainer.childNodes[startOffset] ?? startContainer.childNodes[startOffset - 1] ?? startContainer
}

export function inlineTextFormatState(root: HTMLElement, range?: Range): TextFormatState {
  const current = range ?? (window.getSelection()?.rangeCount ? window.getSelection()!.getRangeAt(0) : undefined)
  if (!current || !root.contains(current.commonAncestorContainer)) return emptyFormat()
  if (current.collapsed) return formatAt(boundaryNode(current), root)
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const nodes: Text[] = []
  let node = walker.nextNode()
  while (node) {
    if (!node.textContent) {
      node = walker.nextNode()
      continue
    }
    const textRange = document.createRange()
    textRange.selectNodeContents(node)
    if (current.compareBoundaryPoints(Range.END_TO_START, textRange) < 0 && current.compareBoundaryPoints(Range.START_TO_END, textRange) > 0) nodes.push(node as Text)
    node = walker.nextNode()
  }
  if (nodes.length === 0) return formatAt(current.commonAncestorContainer, root)
  const states = nodes.map((item) => formatAt(item, root))
  return {
    bold: states.every((state) => state.bold), italic: states.every((state) => state.italic),
    underline: states.every((state) => state.underline), subscript: states.every((state) => state.subscript),
    superscript: states.every((state) => state.superscript),
  }
}

export function sanitizeScriptNesting(root: HTMLElement): void {
  for (const element of [...root.querySelectorAll<HTMLElement>('sub,sup')]) {
    const opposite = element.tagName === 'SUB' ? 'sup' : 'sub'
    if (element.querySelector(opposite)) {
      element.replaceWith(...element.childNodes)
    }
  }
}

export function prepareExclusiveScriptSelection(root: HTMLElement, target: 'sub' | 'sup'): void {
  const selection = window.getSelection()
  if (!selection?.rangeCount || selection.isCollapsed) return
  const range = selection.getRangeAt(0)
  if (!root.contains(range.commonAncestorContainer)) return
  const fragment = range.cloneContents()
  const host = document.createElement('div')
  host.appendChild(fragment)
  const opposite = target === 'sub' ? 'sup' : 'sub'
  host.querySelectorAll(opposite).forEach((element) => element.replaceWith(...element.childNodes))
  sanitizeScriptNesting(host)
  range.deleteContents()
  const inserted = document.createDocumentFragment()
  const children = [...host.childNodes]
  inserted.append(...children)
  range.insertNode(inserted)
  const next = document.createRange()
  next.setStartBefore(children[0] ?? root)
  next.setEndAfter(children[children.length - 1] ?? root)
  selection.removeAllRanges()
  selection.addRange(next)
}
