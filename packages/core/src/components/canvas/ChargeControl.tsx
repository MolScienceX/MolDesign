import { useEffect, useRef, useState } from 'react'
import { message } from '../../../../../shared/i18n'
import { limitMarkerOffset } from '../../ketcher/chargeLayout'
import { editorService } from '../../ketcher/editorService'
import { documentStore } from '../../services/document/documentStore'
import { documentService } from '../../services/document/documentService'
import type { MarkKind, MarkPatch } from '../../services/document/documentPresentation'

type Target = { id: number; kind: MarkKind; left: number; top: number; size: number }
type Point = { x: number; y: number }
type Drag = { id: number; kind: MarkKind; pointer: number; start: Point; original: Point; scale: number; offset?: Point; size: number }

// Hit-test the actual visible sign, circle and radical dot, not Ketcher's much larger atom hit area.
function findCharge(event: PointerEvent) {
  const root = (event.target as Element).closest('[data-ketcher-editor]')
  if (!root || !editorService.currentToolId().startsWith('select')) return
  for (const dot of root.querySelectorAll<SVGCircleElement>('circle[data-electron-kind]')) {
    const box = dot.getBoundingClientRect()
    if (box.width && Math.hypot(event.clientX - box.x - box.width / 2, event.clientY - box.y - box.height / 2) <= Math.max(5, box.width / 2 + 2)) {
      const d = dot.dataset
      return { id: Number(d.electronAtom), kind: d.electronKind as MarkKind, size: Number(d.electronScale),
        original: { x: Number(d.electronX), y: Number(d.electronY) } }
    }
  }
  const signs = root.querySelectorAll<SVGTextElement>('text[data-charge-atom]')
  for (const sign of signs) {
    const id = Number(sign.dataset.chargeAtom)
    const svg = sign.ownerSVGElement
    const matrix = svg?.getScreenCTM()
    if (!matrix || !svg) continue
    const dot = svg.querySelector<SVGCircleElement>(`[data-charge-dot="${id}"]`)
    const near = (node: SVGGraphicsElement, radius: number) => {
      const box = node.getBoundingClientRect()
      return box.height > 0 && Math.hypot(event.clientX - box.x - box.width / 2, event.clientY - box.y - box.height / 2) <= radius
    }
    if (near(sign, Math.max(5, Number(sign.dataset.chargeRadius) * Math.abs(matrix.a) + 1)) ||
        (dot && near(dot, Math.max(5, dot.getBoundingClientRect().width / 2 + 1)))) {
      return { id, kind: 'charge' as const, original: { x: Number(sign.dataset.chargeX), y: Number(sign.dataset.chargeY) }, size: Number(sign.dataset.chargeScale) }
    }
  }
}

export function ChargeControl({ tabId }: { tabId: string }) {
  const [target, setTarget] = useState<Target | null>(null)
  const panel = useRef<HTMLDivElement>(null)
  const sizing = useRef<number | null>(null)
  const preview = useRef(false)
  const showPreview = (id: number, patch: MarkPatch) => {
    const map = documentStore.colorOverrides
    const atomLabels = { ...map.atomLabels, [id]: { ...map.atomLabels?.[id], ...patch } }
    editorService.applyColorOverrides({ ...map, atomLabels })
    preview.current = true
  }
  useEffect(() => {
    const controller = new AbortController()
    const options = { signal: controller.signal, capture: true }
    let drag: Drag | undefined
    const adapter = editorService.get()
    let revision = documentStore.revision
    const active = () => documentStore.activeTabId === tabId && editorService.get() === adapter
    const cancel = () => {
      if (preview.current && active()) editorService.applyColorOverrides(documentStore.colorOverrides)
      preview.current = false
      drag = undefined
      sizing.current = null
      setTarget(null)
    }
    const changed = () => {
      if (!active() || revision !== documentStore.revision) cancel()
      revision = documentStore.revision
    }
    documentStore.listeners.add(changed)
    window.addEventListener('pointerdown', event => {
      if (drag || event.button !== 0 || !event.isPrimary || !active() || panel.current?.contains(event.target as Node)) return
      cancel()
      const hit = findCharge(event)
      if (!hit) return
      event.preventDefault()
      event.stopImmediatePropagation()
      drag = { ...hit, pointer: event.pointerId, start: { x: event.clientX, y: event.clientY }, scale: editorService.modelToClientScale() }
    }, options)
    function move(event: PointerEvent) {
      if (!drag || drag.pointer !== event.pointerId || !active()) return
      event.preventDefault()
      event.stopImmediatePropagation()
      const dx = event.clientX - drag.start.x
      const dy = event.clientY - drag.start.y
      if (!drag.offset && Math.hypot(dx, dy) < 3) return
      drag.offset = limitMarkerOffset({ x: drag.original.x + dx / drag.scale, y: drag.original.y + dy / drag.scale })
      showPreview(drag.id, { [drag.kind + "Offset"]: drag.offset })
    }
    window.addEventListener('pointermove', move, options)
    window.addEventListener('pointerup', event => {
      if (!drag || drag.pointer !== event.pointerId || !active()) return
      move(event)
      const { id, kind, size, offset } = drag
      drag = undefined
      if (offset) {
        cancel()
        documentService.setChargeAppearance(id, kind, { [kind + "Offset"]: offset })
      } else {
        setTarget({ id, kind, size, left: Math.max(8, Math.min(innerWidth - 238, event.clientX + 12)), top: Math.max(8, Math.min(innerHeight - 110, event.clientY + 16)) })
      }
    }, options)
    window.addEventListener('pointercancel', e => {
      if (e.pointerId === drag?.pointer || e.pointerId === sizing.current) cancel()
    }, options)
    window.addEventListener('keydown', e => {
      if (e.key === 'Escape' || e.ctrlKey || e.metaKey || e.key === 'Delete') cancel()
    }, options)
    for (const event of ['blur', 'resize', 'moldesign:tool-change']) window.addEventListener(event, cancel, { signal: controller.signal })
    document.addEventListener('visibilitychange', cancel, options)
    return () => {
      controller.abort()
      documentStore.listeners.delete(changed)
      cancel()
    }
  }, [tabId])

  if (!target) return null
  const commit = (patch: MarkPatch) => {
    if (documentStore.activeTabId !== tabId) return
    sizing.current = null
    if (preview.current) editorService.applyColorOverrides(documentStore.colorOverrides)
    preview.current = false
    documentService.setChargeAppearance(target.id, target.kind, patch)
    setTarget(null)
  }
  return (
    <div className="charge-control" data-testid="charge-control" role="dialog" aria-label={message(`settings.${target.kind}Size`)}
      ref={panel} style={{ left: target.left, top: target.top }}>
      <label>{message(`settings.${target.kind}Size`)}<output>{target.size}%</output></label>
      <input type="range" aria-label={message(`settings.${target.kind}Size`)} min="50" max="200" step="5" value={target.size}
        onPointerDown={e => { sizing.current = e.pointerId; e.currentTarget.setPointerCapture(e.pointerId) }}
        onChange={e => {
          const size = Number(e.target.value)
          setTarget({ ...target, size })
          showPreview(target.id, { [target.kind + "Scale"]: size })
        }}
        onPointerUp={e => { if (sizing.current === e.pointerId) commit({ [target.kind + "Scale"]: Number(e.currentTarget.value) }) }}
        onKeyUp={e => { if (preview.current && sizing.current === null) commit({ [target.kind + "Scale"]: Number(e.currentTarget.value) }) }}
      />
      <div>
        <button type="button" onClick={() => commit({ [target.kind + "Scale"]: undefined })}>{message('charge.follow')}</button>
        <button type="button" onClick={() => commit({ [target.kind + "Offset"]: undefined })}>{message('charge.auto')}</button>
      </div>
    </div>
  )
}
