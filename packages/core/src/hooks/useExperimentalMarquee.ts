import { useEffect } from 'react'
import { editorService } from '../ketcher/editorService'
import { selectEquipmentSet } from '../services/canvas/equipmentSelection'
import { selectPlateSet } from '../services/canvas/plateSelection'
import { documentStore } from '../services/document/documentStore'
import { EQUIPMENT_BY_KIND } from '../services/document/equipmentCatalog'
import { rotatedRectIntersectsPolygon } from '../services/document/graphics'

/** One rectangle in model coordinates owns both experimental layers, regardless of render order. */
export function useExperimentalMarquee(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return
    let start: { clientX: number; clientY: number; pointerId: number; tab: string } | null = null
    const down = (ev: PointerEvent) => {
      if (!ev.isPrimary || ev.button !== 0 || !(ev.target instanceof Element) ||
          !ev.target.closest('[data-ketcher-editor]') || ev.target.closest('[data-plate-id], [data-equipment-id], [data-bracket-handle]')) return
      start = { clientX: ev.clientX, clientY: ev.clientY, pointerId: ev.pointerId, tab: documentStore.activeTabId }
    }
    const cancel = () => { start = null }
    const key = (ev: KeyboardEvent) => { if (ev.key === 'Escape') cancel() }
    const up = (ev: PointerEvent) => {
      if (!start || ev.pointerId !== start.pointerId) return
      const origin = start
      cancel()
      if (origin.tab !== documentStore.activeTabId ||
          Math.max(Math.abs(origin.clientX - ev.clientX), Math.abs(origin.clientY - ev.clientY)) < 4) return
      if (!editorService.get()) return
      const a = editorService.clientPointToModel(origin.clientX, origin.clientY)
      const b = editorService.clientPointToModel(ev.clientX, ev.clientY)
      const box = [a, { x: a.x, y: b.y }, b, { x: b.x, y: a.y }]
      const plates = documentStore.plateObjects.filter(({ x, y, width, height }) =>
        x <= Math.max(a.x, b.x) && x + width >= Math.min(a.x, b.x) &&
        y <= Math.max(a.y, b.y) && y + height >= Math.min(a.y, b.y))
      const ids = documentStore.equipmentObjects.filter(item => {
        const def = EQUIPMENT_BY_KIND.get(item.kind)
        return def && rotatedRectIntersectsPolygon({
          x1: item.x, y1: item.y, angle: item.angle,
          x2: item.x + def.modelWidth * item.scale, y2: item.y + def.modelHeight * item.scale,
        }, box)
      }).map(item => item.id)
      selectPlateSet(plates.map(plate => plate.id), origin.tab)
      selectEquipmentSet(ids, origin.tab)
    }
    const pointerCancel = (ev: PointerEvent) => { if (ev.pointerId === start?.pointerId) cancel() }
    document.addEventListener('pointerdown', down, true)
    document.addEventListener('pointerup', up, true)
    document.addEventListener('pointercancel', pointerCancel, true)
    document.addEventListener('keydown', key, true)
    window.addEventListener('blur', cancel)
    return () => {
      document.removeEventListener('pointerdown', down, true)
      document.removeEventListener('pointerup', up, true)
      document.removeEventListener('pointercancel', pointerCancel, true)
      document.removeEventListener('keydown', key, true)
      window.removeEventListener('blur', cancel)
    }
  }, [enabled])
}
