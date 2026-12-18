import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react'
import { documentStore } from '../../services/document/documentStore'

const HOLD_MS = 400
const DRAG_PX = 6

/** 一个指针只产生一个结果。浏览器在长按松手后仍会合成 click。 */
export function useToolPress(open: () => void, drag?: (event: PointerEvent) => void) {
  const stop = useRef<(() => void) | null>(null)
  const suppressClick = useRef(false)
  useEffect(() => () => stop.current?.(), [])

  const onPointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0 || !event.isPrimary || stop.current) return
    const { pointerId, clientX, clientY, currentTarget: target } = event
    const owner = documentStore.activeTabId
    const controller = new AbortController()
    const options = { capture: true, signal: controller.signal }
    suppressClick.current = true
    target.dataset.holdingTool = 'true'
    const release = () => {
      clearTimeout(timer)
      controller.abort()
      documentStore.listeners.delete(changed)
      delete target.dataset.holdingTool
      stop.current = null
    }
    stop.current = release
    const changed = () => { if (documentStore.activeTabId !== owner) release() }
    const timer = window.setTimeout(() => {
      release()
      if (target.isConnected && documentStore.activeTabId === owner) open()
    }, HOLD_MS)

    documentStore.listeners.add(changed)
    window.addEventListener('pointermove', (e) => {
      if (e.pointerId !== pointerId || Math.hypot(e.clientX - clientX, e.clientY - clientY) < DRAG_PX) return
      release()
      drag?.(e)
    }, options)
    window.addEventListener('pointerup', (e) => {
      if (e.pointerId !== pointerId) return
      suppressClick.current = !target.contains(document.elementFromPoint(e.clientX, e.clientY))
      release()
    }, options)
    window.addEventListener('pointercancel', (e) => { if (e.pointerId === pointerId) release() }, options)
    window.addEventListener('keydown', (e) => { if (e.key === 'Escape') release() }, options)
    window.addEventListener('blur', release, { signal: controller.signal })
    document.addEventListener('visibilitychange', release, { signal: controller.signal })
  }
  return { onPointerDown, suppressClick }
}
