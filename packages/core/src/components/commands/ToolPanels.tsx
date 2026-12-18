import { message } from '../../../../../shared/i18n'
import { ElementColor } from '../../ketcher'
import { editorService } from '../../ketcher/editorService'
import { runToolButton, toolGroups, toolTooltip, type ToolButtonDefinition } from '../../services/commands/toolCatalog'
import { ShellIcon } from '../shell/ShellIcon'
import { ArrowKindPopover } from '../canvas/ArrowKindPopover'
import { activeArrowIcon, arrowKindLabel, getActiveArrowMode, setActiveArrowMode } from '../../services/canvas/arrowKinds'
import { useToolPress } from './useToolPress'
import { useExperimentalDrag } from '../templates/ExperimentalTemplatePanel'
import { documentStore } from '../../services/document/documentStore'
import { useEffect, useLayoutEffect, useRef, useState, type Ref } from 'react'
import { ElementPickerPopover, type ElementPickerKind } from '../canvas/ElementPickerPopover'
import { BASE_ZOOM } from '../../ketcher/editorAdapter'

const elements = [
  ['H', '氢'], ['C', '碳'], ['N', '氮'], ['O', '氧'],
  ['S', '硫'], ['P', '磷'], ['F', '氟'], ['Cl', '氯'],
  ['Br', '溴'], ['I', '碘'], ['B', '硼'], ['Si', '硅'],
] as const

interface ToolButtonProps {
  button: ToolButtonDefinition
  onChange: () => void
}

function ToolButton({ button, onChange }: ToolButtonProps) {
  return (
    <button
      type="button"
      title={toolTooltip(button)}
      aria-label={message(button.id, button.title)}
      data-testid={`mold-${button.testId}`}
      className={editorService.currentToolId() === button.id ? 'tool-active' : ''}
      onClick={() => { runToolButton(button); onChange() }}
    >
      <ShellIcon name={button.icon} />
    </button>
  )
}

function ToolChoices({ button, onChange, experiment, beginPlate }: ToolButtonProps & {
  experiment: boolean
  beginPlate: (event: PointerEvent) => void
}) {
  const arrow = button.id === 'reaction.arrow'
  const tlc = button.id === 'template.experimental'
  const anchor = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const charge = button.tool === 'charge'
  const [choice, setChoice] = useState(() => charge ? button.children?.find((item) => item.icon === button.icon) ?? button : button)
  const [expanded, setExpanded] = useState(false)
  const open = tlc ? experiment : expanded
  const activeId = choice.command?.startsWith('groups.') ? `template.custom.${choice.testId}` : choice.id
  const name = tlc ? message('tool.tlc') : message(choice.id, choice.title)
  const icon = arrow ? activeArrowIcon() : choice.icon
  const hint = arrow ? `${toolTooltip(button)} (${arrowKindLabel(getActiveArrowMode())})`
    : tlc ? message('tool.tlcHint') : toolTooltip(choice)

  const toggle = () => {
    if (tlc) runToolButton(button)
    else setExpanded(!expanded)
  }
  const { onPointerDown, suppressClick } = useToolPress(toggle, tlc ? beginPlate : undefined)
  const select = (tool: ToolButtonDefinition) => {
    setExpanded(false)
    setChoice(tool)
    runToolButton(tool)
    onChange()
  }

  useLayoutEffect(() => {
    if (!expanded) return
    const close = () => setExpanded(false)
    const bounds = anchor.current?.getBoundingClientRect()
    if (menu.current && bounds) {
      const edge = anchor.current?.closest('.left-tool-panel')?.getBoundingClientRect().right ?? bounds.right
      menu.current.style.left = `${edge + 5}px`
      menu.current.style.top = `${Math.max(6, Math.min(bounds.top, innerHeight - menu.current.offsetHeight - 6))}px`
    }
    const outside = (e: PointerEvent) => {
      const target = e.target as Element
      if (!target.closest('.arrow-kind-popover') && !anchor.current?.contains(target) && !menu.current?.contains(target)) close()
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      close()
      anchor.current?.focus({ preventScroll: true })
    }
    const tab = documentStore.activeTabId
    const changed = () => { if (documentStore.activeTabId !== tab) close() }
    documentStore.listeners.add(changed)
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', escape, true)
    window.addEventListener('blur', close)
    window.addEventListener('resize', close)
    return () => {
      documentStore.listeners.delete(changed)
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('keydown', escape, true)
      window.removeEventListener('blur', close)
      window.removeEventListener('resize', close)
    }
  }, [expanded])

  return (
    <>
      <button
        type="button"
        ref={anchor}
        className={`tool-options${editorService.currentToolId() === activeId ? ' tool-active' : ''}`}
        data-testid={`mold-${button.testId}`}
        data-tool-choice={choice.id}
        aria-label={name}
        aria-haspopup={arrow || tlc ? 'dialog' : 'menu'}
        aria-expanded={open}
        aria-description={message('tool.longPress')}
        title={`${hint}\n${message('tool.longPress')}${charge || button.tool === 'radical' ? '\n' + message('charge.hint') : ''}`}
        onPointerDown={onPointerDown}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' && !event.repeat) {
            event.preventDefault()
            toggle()
          }
        }}
        onClick={(event) => {
          if (event.detail && suppressClick.current) return
          if (tlc) {
            if (experiment) toggle()
            editorService.placeOnCanvas(button.id, beginPlate)
            onChange()
          } else select(choice)
        }}
      >
        <ShellIcon name={icon} />
      </button>
      {expanded && arrow && (
        <ArrowKindPopover
          anchor={anchor.current}
          onPick={(mode) => { setActiveArrowMode(mode); select(button) }}
          onClose={() => setExpanded(false)}
        />
      )}
      {expanded && button.children && (
        <div ref={menu} className="tool-children-popover tool-choices-icons" role="menu" aria-label={message(button.id, button.title)}>
          {button.children.map((child) => (
            <button
              key={child.id}
              type="button"
              role="menuitem"
              title={message(child.id, child.title)}
              aria-label={message(child.id, child.title)}
              data-testid={`mold-${child.testId}`}
              onClick={() => select(child)}
            >
              <ShellIcon name={child.icon} />
            </button>
          ))}
        </div>
      )}
    </>
  )
}

export function LeftToolBar({ onChange, panelRef, experimentalOpen }: {
  onChange: () => void
  panelRef?: Ref<HTMLElement>
  experimentalOpen: boolean
}) {
  const { beginDrag, preview } = useExperimentalDrag(onChange)
  return (
    <aside ref={panelRef} className="left-tool-panel" data-testid="mold-left-toolbar" data-active-tool={editorService.currentToolId()}>
      <div className="left-tool-scroll" data-testid="mold-left-toolbar-buttons">
        {toolGroups.map((group) => (
          <section className="tool-group" data-tool-group={group.id} key={group.id}>
            <div className="tool-grid">
              {group.buttons.map((button) => (
                button.children || button.id === 'reaction.arrow' || button.id === 'template.experimental'
                  ? <ToolChoices key={button.id} button={button} onChange={onChange} experiment={experimentalOpen} beginPlate={beginDrag} />
                  : <ToolButton key={button.id} button={button} onChange={onChange} />
              ))}
            </div>
          </section>
        ))}
      </div>
      {preview}
    </aside>
  )
}

export function RightElementPanel({ onChange }: { onChange: () => void }) {
  const [picker, setPicker] = useState<ElementPickerKind | null>(null)
  const anchorRef = useRef<HTMLElement | null>(null)
  useEffect(() => {
    const close = (event: PointerEvent) => {
      const target = event.target as Element
      if (target.closest('[data-testid="mold-period-table"], [data-testid="mold-extended-table"]')) return
      if (!target.closest('.element-picker-popover')) setPicker(null)
    }
    document.addEventListener('pointerdown', close, true)
    return () => document.removeEventListener('pointerdown', close, true)
  }, [])
  useEffect(() => {
    if (!picker) return
    const close = (event: KeyboardEvent) => {
      if (event.code !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setPicker(null)
    }
    document.addEventListener('keydown', close, true)
    return () => document.removeEventListener('keydown', close, true)
  }, [picker])
  const open = (kind: ElementPickerKind, anchor: HTMLElement) => {
    anchorRef.current = anchor
    setPicker((current) => current === kind ? null : kind)
  }
  return (
    <aside className="right-element-panel" data-testid="mold-right-toolbar">
      <div className="periodic-buttons">
        <button type="button" title={message('tools.periodic')} aria-label={message('tools.periodic')} data-testid="mold-period-table" onClick={(event) => open('period', event.currentTarget)}><ShellIcon name="period-table" /></button>
        <button type="button" title={message('tools.extendedPeriodic')} aria-label={message('tools.extendedPeriodic')} data-testid="mold-extended-table" onClick={(event) => open('extended', event.currentTarget)}><ShellIcon name="extended-table" /></button>
      </div>
      <div className="element-grid">
        {elements.map(([symbol]) => (
          <button
            type="button"
            key={symbol}
            title={`${message(`element.${symbol}`)} (${symbol})`}
            aria-label={`${message(`element.${symbol}`)} (${symbol})`}
            data-testid={`mold-atom-${symbol}`}
            className={editorService.currentToolId() === `atom.${symbol}` ? 'tool-active' : ''}
            style={{ color: ElementColor[symbol] ?? 'var(--color-text)' }}
            onClick={() => {
              editorService.selectTool('atom', { label: symbol }, `atom.${symbol}`)
              onChange()
            }}
          >
            {symbol}
          </button>
        ))}
        <button
          type="button"
          title={message('tools.anyElement')}
          aria-label={message('tools.anyElementR')}
          data-testid="mold-any-element"
          className={editorService.currentToolId() === 'atom.A' ? 'any-element tool-active' : 'any-element'}
          onClick={() => {
            editorService.selectTool('atom', { label: 'A', pseudo: 'A', type: 'gen' }, 'atom.A')
            onChange()
          }}
        ><ShellIcon name="any-atom" /></button>
      </div>
      {picker && anchorRef.current && <ElementPickerPopover kind={picker} anchor={anchorRef.current} onClose={() => setPicker(null)} onChange={onChange} />}
    </aside>
  )
}

interface ViewBarProps {
  zoom: number
  grid: boolean
  onZoom: () => void
  onGrid: () => void
  onToolChange: () => void
}

export function BottomViewBar({ zoom, grid, onZoom, onGrid, onToolChange }: ViewBarProps) {
  return (
    <div className="bottom-view-bar" data-testid="mold-bottom-toolbar">
      <button type="button" title={message('text')} aria-label={message('text')} data-testid="mold-text" className={editorService.currentToolId() === 'text' ? 'tool-active' : ''} onClick={() => { editorService.selectTool('text'); onToolChange() }}><ShellIcon name="text" /></button>
      <span className="view-separator" />
      <button type="button" title={message('select:rectangle')} aria-label={message('select:rectangle')} data-testid="mold-select-rectangle" className={editorService.currentToolId() === 'select:rectangle' ? 'tool-active' : ''} onClick={() => { editorService.selectTool('select', 'rectangle'); onToolChange() }}><ShellIcon name="select-rectangle" /></button>
      <button type="button" title={message('select:lasso')} aria-label={message('select:lasso')} data-testid="mold-select-lasso" className={editorService.currentToolId() === 'select:lasso' ? 'tool-active' : ''} onClick={() => { editorService.selectTool('select', 'lasso'); onToolChange() }}><ShellIcon name="select-lasso" /></button>
      <button type="button" title={message('hand')} aria-label={message('hand')} data-testid="mold-hand" className={editorService.currentTool() === 'hand' ? 'tool-active' : ''} onClick={() => { editorService.selectTool('hand'); onToolChange() }}><ShellIcon name="hand" /></button>
      <span className="view-separator" />
      <button type="button" title={message('view.zoomIn')} aria-label={message('view.zoomIn')} data-testid="mold-zoom-in" onClick={() => { editorService.zoomIn(); onZoom() }}><ShellIcon name="zoom-in" /></button>
      <button type="button" title={message('view.zoomReset')} aria-label={message('view.zoomReset')} data-testid="mold-zoom-default" onClick={() => { editorService.zoomReset(); onZoom() }}><span className="zoom-value">{Math.round(zoom / BASE_ZOOM * 100)}%</span></button>
      <button type="button" title={message('view.zoomOut')} aria-label={message('view.zoomOut')} data-testid="mold-zoom-out" onClick={() => { editorService.zoomOut(); onZoom() }}><ShellIcon name="zoom-out" /></button>
      <button type="button" title={message('view.zoomFit')} aria-label={message('view.zoomFit')} data-testid="mold-zoom-fit" onClick={() => { editorService.zoomToFit(); onZoom() }}><ShellIcon name="fit" /></button>
      <span className="view-separator" />
      <button type="button" title={message('view.grid')} aria-label={message('view.grid')} data-testid="mold-grid-toggle" className={grid ? 'tool-active' : ''} onClick={onGrid}><ShellIcon name="grid" /></button>
    </div>
  )
}
