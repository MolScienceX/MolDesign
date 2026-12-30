declare const __PREDICTION_FRAME__: string

// Each invocation owns exactly one opaque frame and one channel. Queue the
// verified bytes on the port, never on the shared window message bus.
export function openPredictionFrame(fail: () => void) {
  const frame = document.createElement('iframe')
  frame.hidden = true
  frame.title = 'MolSpect-NMR-offline calculation'
  frame.setAttribute('sandbox', 'allow-scripts')
  frame.srcdoc = __PREDICTION_FRAME__
  const { port1: port, port2 } = new MessageChannel()
  const observer = new MutationObserver(() => { if (!frame.isConnected) fail() })
  const timeout = window.setTimeout(fail, 25000)
  let sent = false
  const close = () => {
    window.clearTimeout(timeout)
    observer.disconnect()
    frame.onload = frame.onerror = null
    port.close()
    if (!sent) port2.close()
    frame.remove()
  }
  frame.onerror = fail
  frame.onload = () => {
    if (sent || !frame.contentWindow) return fail()
    try {
      frame.contentWindow.postMessage('predict-once', '*', [port2])
      sent = true
    } catch { fail() }
  }
  try {
    observer.observe(document.body, { childList: true })
    document.body.appendChild(frame)
  } catch (error) {
    close()
    throw error
  }
  return { port, close }
}
