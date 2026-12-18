import { useEffect, useRef } from 'react'
import { sanitizeScriptNesting } from '../../ketcher/editorText'
import { isComposingKeyboardEvent } from '../../services/input/keyboardFocus'
import { PARAGRAPH_WIDTH } from '../../ketcher/paragraphLayout'

export interface InlineTextPosition {
  clientX: number
  clientY: number
  left: number
  top: number
}

export interface InlineTextContent {
  text: string
  html: string
}

export function InlineTextEditor({ position, initialHtml = '', appearance, textId, onCommit, onCancel }: {
  position: InlineTextPosition
  initialHtml?: string
  appearance: { font: string; size: number; zoom: number }
  textId?: number
  onCommit: (content: InlineTextContent) => void
  onCancel: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const editor = ref.current as (HTMLDivElement & { __moldTextRange?: Range }) | null
    if (!editor) return
    editor.innerHTML = initialHtml
    delete editor.__moldTextRange
    editor.focus()
    const range = document.createRange()
    range.selectNodeContents(editor)
    range.collapse(true)
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
  }, [initialHtml])
  return (
    <div className="inline-text-editor" style={{ left: position.left, top: position.top, width: PARAGRAPH_WIDTH, fontFamily: appearance.font, fontSize: appearance.size, transform: `scale(${appearance.zoom})` }}>
      {textId !== undefined && <style>{`.canvas-region [data-ketcher-editor] text[data-text-id="${textId}"] { visibility: hidden; }`}</style>}
      <div
        ref={ref}
        className="mold-paragraph-layout"
        data-testid="inline-text-editor"
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-label="画布文本"
        onBlur={() => {
          const selection = window.getSelection()
          if (ref.current && selection?.rangeCount && ref.current.contains(selection.getRangeAt(0).commonAncestorContainer)) {
            (ref.current as HTMLDivElement & { __moldTextRange?: Range }).__moldTextRange = selection.getRangeAt(0).cloneRange()
          }
        }}
        onKeyDown={(event) => {
          if (isComposingKeyboardEvent(event.nativeEvent)) return
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault()
            if (ref.current) sanitizeScriptNesting(ref.current)
            onCommit({ text: ref.current?.textContent ?? '', html: ref.current?.innerHTML ?? '' })
          } else if (event.key === 'Escape') {
            event.preventDefault()
            onCancel()
          }
        }}
      />
    </div>
  )
}
