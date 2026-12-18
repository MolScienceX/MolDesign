/** Long press shares hit testing and commands with the canvas context menu. */
export function bindTouchContextMenu(root: Document, accept: (target: Element) => boolean, open: (target: Element, event: PointerEvent) => void) {
  let pending: { event: PointerEvent; timer: ReturnType<typeof setTimeout> } | undefined
  function cancel() {
    if (pending) clearTimeout(pending.timer)
    pending = undefined
  }
  function down(event: PointerEvent) {
    cancel()
    const target = event.target
    if (event.pointerType !== 'touch' || !event.isPrimary || !(target instanceof Element) || !accept(target)) return
    const timer = setTimeout(() => {
      pending = undefined
      if (target.isConnected && accept(target)) open(target, event)
    }, 550)
    pending = { event, timer }
  }
  function move(event: PointerEvent) {
    if (pending?.event.pointerId === event.pointerId &&
        Math.hypot(event.clientX - pending.event.clientX, event.clientY - pending.event.clientY) > 8) cancel()
  }
  root.addEventListener('pointerdown', down, true)
  root.addEventListener('pointermove', move, true)
  for (const type of ['pointerup', 'pointercancel', 'contextmenu', 'visibilitychange']) root.addEventListener(type, cancel, true)
  return () => {
    cancel()
    root.removeEventListener('pointerdown', down, true)
    root.removeEventListener('pointermove', move, true)
    for (const type of ['pointerup', 'pointercancel', 'contextmenu', 'visibilitychange']) root.removeEventListener(type, cancel, true)
  }
}
