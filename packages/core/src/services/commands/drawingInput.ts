import { editorService } from '../../ketcher/editorService'
import { adjacentAtom, applyHotspot, focusSelectedAtom, hotspotPosition, transformByArrow, type Hotspot } from '../../ketcher/drawingHotspots'
import { documentService } from '../document/documentService'
import { drawingAction, drawingBindings, drawingKey } from './drawingKeys'

type OpenLabel = (point: MouseEvent, id: number) => void
const popups = '.context-menu, .full-menu-popup, .toolbar-dropdown, .element-picker-popover, .tool-children-popover, .arrow-kind-popover, .template-panel, .nmr-export-dropdown, [data-holding-tool]'

export function drawingInput(openLabel: OpenLabel, marker: HTMLElement | null) {
  let point: PointerEvent | null = null
  let next: Hotspot | null = null
  const reset = () => {
    point = null
    next = null
    if (marker) marker.hidden = true
  }
  const move = (event: PointerEvent) => {
    reset()
    if (!event.buttons && (event.target as Element)?.closest?.('[data-ketcher-editor]')) point = event
  }
  const focusAtom = (id: number) => {
    const pos = hotspotPosition(id)
    if (!pos || !marker) { reset(); return }
    const { x, y } = pos
    marker.style.left = x + 'px'
    marker.style.top = y + 'px'
    marker.hidden = false
    next = { kind: 'atom', id }
  }
  const handle = (event: KeyboardEvent, run: (id: string) => void) => {
    if (event.defaultPrevented || event.isComposing || document.querySelector(popups)) return
    const active = document.activeElement
    if (active?.closest('select, [role="dialog"], button, a, [role="button"]')) return
    const consume = () => { event.preventDefault(); event.stopPropagation() }
    const arrow = event.code.startsWith('Arrow')
    if (arrow && (event.shiftKey || event.ctrlKey || event.altKey)) {
      reset()
      if (event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey && editorService.selection().atoms?.length) {
        consume()
        run('structure.3d')
      } else if (transformByArrow(event)) consume()
      return
    }
    if (event.code === 'Escape' || event.ctrlKey || event.altKey || event.metaKey) { reset(); return }
    const key = drawingKey(event)
    if (!key && !arrow && event.code !== 'Space' && event.code !== 'Tab') return
    const canvas = point && document.elementFromPoint(point.clientX, point.clientY)?.closest('[data-ketcher-editor]')
    const target = next ?? (canvas && point ? editorService.findStructureItem(point) : null)
    if (arrow && target?.kind === 'atom') {
      const chosen = adjacentAtom(target.id, event.code)
      consume()
      focusAtom(chosen)
      return
    }
    if (!target && (key === 'Enter' || event.code === 'Tab' && !event.shiftKey)) {
      const id = focusSelectedAtom()
      if (id !== undefined) {
        consume()
        focusAtom(id)
      }
      return
    }
    const scope = target?.kind ?? 'canvas'
    const select = event.code === 'Space' || (event.code === 'Tab' && !event.shiftKey)
    const action = target && select ? 'molecule' : drawingAction(scope, key)
    if (!action) {
      if (key && drawingBindings.some(row => row.scope === scope && row.key === key)) consume()
      return
    }
    consume()
    if (event.repeat) return
    if (!target) { run(action); return }
    if (action === 'label') {
      focusAtom(target.id)
      if (marker && !marker.hidden) openLabel(new MouseEvent('click', {
        clientX: parseFloat(marker.style.left), clientY: parseFloat(marker.style.top),
      }), target.id)
      reset()
      return
    }
    if (action === 'bold') { documentService.toggleBoldBonds([target.id]); return }
    if (action === 'positive' || action === 'negative') {
      const { charge } = editorService.atomProperties(target.id)
      documentService.setAtomMark(target.id, { charge: charge + (action === 'positive' ? 1 : -1) })
      return
    }
    const result = applyHotspot(target, action)
    if (!result) reset()
    else if (result.kind === 'atom') focusAtom(result.id)
  }
  return { move, reset, handle }
}
