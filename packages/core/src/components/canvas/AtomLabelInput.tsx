import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { isComposingKeyboardEvent } from '../../services/input/keyboardFocus'
import { TextFormatToolbar } from './TextFormatToolbar'
import { editorService, saveInlineTextSelection, selectedLabelRange } from '../../ketcher/editorService'

import type { AtomLabelRun, AtomLabelStyle } from '../../ketcher/editorAdapter'
import { message } from '../../../../../shared/i18n'

export interface AtomLabelEdit {
  atomId: number
  tabId: string
  displayLabel: string
  initialStyle: AtomLabelStyle
  initialLabel: string
  clientX: number
  clientY: number
}

interface ResolvedRun {
  fontFamily?: string
  fontSize?: number
  bold?: boolean
  italic?: boolean
  underline?: boolean
  superscript?: boolean
  subscript?: boolean
  color?: string
}

/** 只取逐字符范围；整标签字体、下划线、颜色由编辑区容器和提交的 style 表示。 */
function resolveCharRun(style: AtomLabelStyle, index: number): ResolvedRun {
  const run: ResolvedRun = {}
  for (const item of style.runs ?? []) {
    if (index < item.start || index >= item.end) continue
    if (item.fontFamily) run.fontFamily = item.fontFamily
    if (item.fontSize !== undefined) run.fontSize = item.fontSize
    if (item.bold) run.bold = true
    if (item.italic) run.italic = true
    if (item.underline) run.underline = true
    if (item.superscript) run.superscript = true
    if (item.subscript) run.subscript = true
    if (item.color) run.color = item.color
  }
  return run
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/** 用一层内联标记表示已有字符范围样式；光标和选区仍按原字符序列工作。 */
function buildEditorHtml(label: string, style: AtomLabelStyle): string {
  let html = ''
  let plain = ''
  const flush = () => { html += escapeHtml(plain); plain = '' }
  ;[...label].forEach((char, index) => {
    const run = resolveCharRun(style, index)
    const styled = run.bold || run.italic || run.underline || run.superscript || run.subscript || run.fontFamily || run.fontSize || run.color
    if (!styled) { plain += char; return }
    flush()
    const css: string[] = []
    if (run.fontFamily) css.push(`font-family:${run.fontFamily}`)
    if (run.fontSize) css.push(`font-size:${run.fontSize}px`)
    if (run.color) css.push(`color:${run.color}`)
    let piece = escapeHtml(char)
    if (run.superscript) piece = `<sup>${piece}</sup>`
    else if (run.subscript) piece = `<sub>${piece}</sub>`
    if (run.bold) piece = `<b>${piece}</b>`
    if (run.italic) piece = `<i>${piece}</i>`
    if (run.underline) piece = `<u>${piece}</u>`
    if (css.length) piece = `<span style="${css.join(';')}">${piece}</span>`
    html += piece
  })
  flush()
  return html
}

function sameRun(left: AtomLabelRun, right: AtomLabelRun): boolean {
  return left.fontFamily === right.fontFamily && left.fontSize === right.fontSize
    && !!left.bold === !!right.bold && !!left.italic === !!right.italic
    && !!left.underline === !!right.underline && !!left.superscript === !!right.superscript
    && !!left.subscript === !!right.subscript && left.color === right.color
}

function hasRunFields(run: AtomLabelRun): boolean {
  return Boolean(run.fontFamily || run.fontSize || run.bold || run.italic || run.underline || run.superscript || run.subscript || run.color)
}

/** 从编辑区 DOM 读取逐字符样式，合并为连续范围。 */
function readRuns(root: HTMLElement): AtomLabelRun[] {
  const runs: AtomLabelRun[] = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  let next = walker.nextNode()
  let index = 0
  while (next) {
    const text = next.textContent ?? ''
    for (let offset = 0; offset < text.length; offset += 1) {
      const run: AtomLabelRun = { start: 0, end: 0 }
      let element = next.parentElement
      while (element && element !== root) {
        const tag = element.tagName.toLowerCase()
        if (tag === 'b' || tag === 'strong') run.bold = true
        if (tag === 'i' || tag === 'em') run.italic = true
        if (tag === 'u') run.underline = true
        if (tag === 'sup') run.superscript = true
        if (tag === 'sub') run.subscript = true
        if (tag === 'font') {
          const face = element.getAttribute('face')
          if (face && !run.fontFamily) run.fontFamily = face.split(',')[0].replace(/["']/g, '').trim()
          const size = element.getAttribute('size')
          if (size && /^\d+$/.test(size) && run.fontSize === undefined) run.fontSize = Number(size) + 8
        }
        const style = element.style
        if (style.fontWeight && (style.fontWeight === 'bold' || Number.parseInt(style.fontWeight, 10) >= 600)) run.bold = true
        if (style.fontStyle === 'italic') run.italic = true
        if (style.textDecoration.includes('underline')) run.underline = true
        if (style.fontFamily && !run.fontFamily) run.fontFamily = style.fontFamily.replace(/["']/g, '').split(',')[0].trim()
        if (style.fontSize.endsWith('px') && run.fontSize === undefined) run.fontSize = Number.parseFloat(style.fontSize)
        if (style.color && !run.color) {
          const rgb = style.color.match(/^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/)
          if (rgb) run.color = '#' + rgb.slice(1).map(value => Number(value).toString(16).padStart(2, '0')).join('')
        }
        if (style.verticalAlign === 'super') run.superscript = true
        if (style.verticalAlign === 'sub') run.subscript = true
        element = element.parentElement
      }
      if (hasRunFields(run)) {
        const previous = runs[runs.length - 1]
        if (previous && sameRun(previous, run) && previous.end === index) previous.end = index + 1
        else runs.push({ ...run, start: index, end: index + 1 })
      }
      index += 1
    }
    next = walker.nextNode()
  }
  return runs
}

/** 结构标签的行内逐字符编辑：Enter/失焦提交，Esc 取消，空串不产生修改。 */
export function AtomLabelInput({ edit, onCommit, onCancel }: {
  edit: AtomLabelEdit
  onCommit: (label: string, style: AtomLabelStyle, runs: AtomLabelRun[]) => void
  onCancel: () => void
}) {
  const [style, setStyle] = useState(edit.initialStyle)
  const settled = useRef(false)
  const inputRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const editor = inputRef.current
    if (!editor) return
    editor.innerHTML = buildEditorHtml(edit.displayLabel, edit.initialStyle)
    editor.focus()
    const range = document.createRange()
    range.selectNodeContents(editor)
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
  }, [edit.displayLabel, edit.initialStyle])

  const settle = (commit: boolean) => {
    // Enter 与随后的 blur 只能提交一次，避免生成两条历史
    if (settled.current) return
    settled.current = true
    if (!commit) { onCancel(); return }
    const editor = inputRef.current
    const text = (editor?.textContent ?? '').replace(/\u00a0/g, ' ').trim()
    if (!text) {
      onCancel()
      return
    }
    onCommit(text, style, editor ? readRuns(editor) : [])
  }

  const reset = () => {
    setStyle({})
    const editor = inputRef.current
    if (!editor) return
    editor.textContent = edit.displayLabel
    editor.focus()
    const range = document.createRange()
    range.selectNodeContents(editor)
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
  }

  useLayoutEffect(() => {
    const input = inputRef.current!
    const toolbar = input.nextElementSibling as HTMLElement
    const position = () => {
      const box = input.getBoundingClientRect()
      const left = Math.min(box.left + (box.width - toolbar.offsetWidth) / 2, innerWidth - toolbar.offsetWidth - 8)
      toolbar.style.left = Math.max(8, left) - box.left + 'px'
      toolbar.style.top = (box.bottom + 6 + toolbar.offsetHeight > innerHeight ? -toolbar.offsetHeight - 6 : box.height + 6) + 'px'
    }
    const observer = new ResizeObserver(position)
    observer.observe(input)
    observer.observe(toolbar)
    position()
    window.addEventListener('resize', position)
    return () => { observer.disconnect(); window.removeEventListener('resize', position) }
  }, [])

  const partialSelection = () => {
    const input = inputRef.current!
    const range = selectedLabelRange(input)
    return range && range.toString().length < (input.textContent?.length ?? 0)
  }
  const applyStyle = (property: 'font-family' | 'font-size' | 'color', value: string) => {
    if (property === 'font-size' || (value && partialSelection())) {
      editorService.applyTextStyle(property, value)
      return
    }
    inputRef.current?.querySelectorAll<HTMLElement>('[style]').forEach(node => node.style.removeProperty(property))
    setStyle(current => ({ ...current, [property === 'color' ? 'color' : 'fontFamily']: value || undefined }))
  }

  const contentStyle: React.CSSProperties = {
    ...(style.fontFamily && { fontFamily: style.fontFamily }),
    ...(style.underline && { textDecoration: 'underline' }),
    ...(style.color && { color: style.color }),
  }

  return (
    <div className="atom-label-editor" data-testid="atom-label-editor"
      style={{ left: edit.clientX, top: edit.clientY }}
      onPointerDownCapture={saveInlineTextSelection}
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return
        if (event.relatedTarget instanceof Element && event.relatedTarget.closest('.text-format-tools, .symbol-panel')) return
        settle(!event.relatedTarget?.closest('.document-tabs'))
      }}
      onKeyDown={(event) => {
        if (isComposingKeyboardEvent(event.nativeEvent)) return
        if (event.key === 'Escape' || event.key === 'Enter') {
          event.preventDefault()
          event.stopPropagation()
          settle(event.key === 'Enter')
        }
      }}>
      <div ref={inputRef} className="atom-label-input" data-testid="atom-label-input" role="textbox"
        aria-label={message('label.atom')} contentEditable suppressContentEditableWarning style={contentStyle} />
      <TextFormatToolbar editing atomLabel={{
        font: style.fontFamily, underline: style.underline,
        actions: <>
          <input type="color" data-testid="atom-label-color" aria-label={message('label.color')} title={message('label.color')}
            defaultValue={style.color ?? '#000000'} onChange={(event) => applyStyle('color', event.target.value)} />
          <button type="button" className="text-format-button" data-testid="atom-label-reset" title={message('label.reset')} aria-label={message('label.reset')} onClick={reset}>↺</button>
          <button type="button" className="text-format-button" data-testid="atom-label-apply" title={message('label.apply')} aria-label={message('label.apply')} onClick={() => settle(true)}>✓</button>
        </>,
      }} onStyle={applyStyle} onRun={command => {
        if (command.id === 'text.underline' && !partialSelection()) setStyle(current => ({ ...current, underline: !current.underline }))
        else void command.run()
      }} />
    </div>
  )
}
