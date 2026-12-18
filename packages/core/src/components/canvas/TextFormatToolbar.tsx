import { useEffect, useState, type MouseEvent } from 'react'
import { commandById, type Command } from '../../services/commands/commandRegistry'
import { editorService, saveInlineTextSelection } from '../../ketcher/editorService'
import { FONT_CHOICES } from '../../../../../shared/fonts'
import { message } from '../../../../../shared/i18n'
import { SymbolPanel } from '../commands/SymbolPanel'

const labels: Record<string, React.ReactNode> = {
  'text.bold': 'B',
  'text.italic': 'I',
  'text.underline': 'U',
  'text.subscript': <>X<sub>2</sub></>,
  'text.superscript': <>X<sup>2</sup></>,
  'text.symbols': 'Ω',
}

const fallbackAppearance = { font: 'Arial', size: 13, zoom: 1 }

function readAppearance(): typeof fallbackAppearance {
  try {
    return editorService.paragraphAppearance()
  } catch {
    // 顶栏在启动阶段就可能承载横框；编辑器尚未就绪时先用默认值，不阻塞启动。
    return fallbackAppearance
  }
}

export function TextFormatToolbar({ atomLabel, position, variant = 'float', editing, symbolsOpen = false, onSymbols, onRun, onStyle, onDismiss }: {
  atomLabel?: { font?: string; underline?: boolean; actions: React.ReactNode }
  position?: { left: number; top: number }
  /** float：画布上的浮动横框；inline：固定在顶部导航栏里的整条横框。 */
  variant?: 'float' | 'inline'
  editing: boolean
  /** 符号面板由 App 统一持有；同一时刻只在一个横框里渲染一个面板。 */
  symbolsOpen?: boolean
  onSymbols?: () => void
  onRun: (command: Command) => void
  onStyle: (property: 'font-family' | 'font-size', value: string) => void
  onDismiss?: () => void
}) {
  const [format, setFormat] = useState(editorService.getTextFormatState())
  const [alignment, setAlignment] = useState('left')
  const appearance = readAppearance()

  useEffect(() => {
    const update = () => {
      setFormat(editorService.getTextFormatState())
      const node = window.getSelection()?.anchorNode
      const element = node instanceof HTMLElement ? node : node?.parentElement
      if (element?.closest('.inline-text-editor')) setAlignment(getComputedStyle(element).textAlign)
    }
    document.addEventListener('selectionchange', update)
    window.addEventListener('moldesign:text-format-change', update)
    return () => {
      document.removeEventListener('selectionchange', update)
      window.removeEventListener('moldesign:text-format-change', update)
    }
  }, [])

  const preserve = (event: MouseEvent) => {
    saveInlineTextSelection()
    if (document.activeElement instanceof HTMLElement && document.activeElement.isContentEditable) event.preventDefault()
  }

  return (
    <div
      className={`text-format-tools ${variant === 'float' ? 'text-format-float' : 'text-format-inline'}`}
      data-testid="text-format-toolbar"
      data-variant={variant}
      style={variant === 'float' ? position : undefined}
      onPointerDownCapture={saveInlineTextSelection}
    >
      <select aria-label={message('settings.font')} title={message('settings.font')} data-testid={atomLabel ? 'atom-label-font' : undefined} defaultValue={atomLabel ? atomLabel.font ?? '' : appearance.font} onFocus={saveInlineTextSelection} onChange={(event) => onStyle('font-family', event.target.value)}>
        {atomLabel && <option value="">{message('label.inherit')}</option>}
        {atomLabel && <option value="Calibri">Calibri</option>}
        {FONT_CHOICES.map((font) => <option key={font.value} value={font.value}>{font.label}</option>)}
      </select>
      <input aria-label={message('settings.fontSize')} title={message('settings.fontSize')} type="number" min="6" max="96" defaultValue={appearance.size} onFocus={saveInlineTextSelection} onInput={(event) => {
        const size = Number(event.currentTarget.value)
        if (size >= 6 && size <= 96) onStyle('font-size', `${size}px`)
      }} />
      {['text.bold', 'text.italic', 'text.underline', 'text.subscript', 'text.superscript', 'text.symbols'].map((id) => {
        if (atomLabel && id === 'text.symbols') return null
        const command = commandById(id)
        const active = (id === 'text.underline' && atomLabel?.underline) || format[id.replace('text.', '') as keyof typeof format] || false
        return (
          <button
            type="button"
            key={id}
            data-testid={atomLabel && id === 'text.underline' ? 'atom-label-underline' : undefined}
            title={id === 'text.symbols' && !editing ? message('shell.editTextFirst') : command.title}
            aria-label={command.title}
            aria-pressed={active}
            disabled={id === 'text.symbols' && !editing}
            className={`text-format-button ${id} ${active ? 'tool-active' : ''}`}
            onMouseDown={preserve}
            onClick={() => id === 'text.symbols' && onSymbols ? onSymbols() : onRun(command)}
          >
            <span aria-hidden style={{ fontStyle: id === 'text.italic' ? 'italic' : undefined, textDecoration: id === 'text.underline' ? 'underline' : undefined, fontWeight: id === 'text.bold' ? 700 : undefined }}>{labels[id]}</span>
          </button>
        )
      })}
      {atomLabel ? atomLabel.actions : (['left', 'center', 'right', 'justify'] as const).map(value => {
        const command = commandById(`text.align${value.charAt(0).toUpperCase()}${value.slice(1)}`)
        return <button type="button" className="text-format-button" key={value} title={command.title} aria-label={command.title} aria-pressed={editing && alignment === value}
          onMouseDown={preserve} onClick={() => onRun(command)}>
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.5">
            {[3, 6.5, 10, 13.5].map((y, i) => {
              const width = i % 2 === 0 || value === 'justify' ? 14 : 9
              const x = value === 'right' ? 15 - width : value === 'center' ? (16 - width) / 2 : 1
              return <path key={y} d={`M ${x},${y} h ${width}`} />
            })}
          </svg>
        </button>
      })}
      {onDismiss && <button type="button" className="text-format-close" aria-label={message('shell.close')} onClick={onDismiss}>×</button>}
      {symbolsOpen && editing && <SymbolPanel onInsert={(symbol) => {
        // 插入目标只来自当前行内编辑选区；编辑已经结束时不再执行，避免页面异常。
        if (!document.querySelector('.inline-text-editor [contenteditable="true"]')) {
          onSymbols?.()
          return
        }
        editorService.insertTextSymbol(symbol)
      }} />}
    </div>
  )
}
