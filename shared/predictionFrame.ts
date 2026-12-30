// Static, hash-authorized bootstrap. Only the child frame owns the blob URL.
// Never interpolate a package or document into the frame's HTML.
export const bootstrap = `'use strict';
function connect(event) {
  if (event.source !== parent || event.data !== 'predict-once' || event.ports.length !== 1) return
  removeEventListener('message', connect)
  const port = event.ports[0]
  let worker, url
  function dispose() {
    port.close()
    worker?.terminate()
    if (url) URL.revokeObjectURL(url)
  }
  function finish(data) {
    port.postMessage(data)
    dispose()
  }
  const fail = () => finish(null)
  addEventListener('pagehide', dispose, { once: true })
  port.onmessageerror = fail
  port.onmessage = ({ data: input }) => {
    port.onmessage = null
    try {
      if (input.kind !== 'predict' || !(input.program instanceof Uint8Array)) return fail()
      url = URL.createObjectURL(new Blob([input.program], { type: 'text/javascript' }))
      worker = new Worker(url, { name: 'predict.worker' })
      worker.onerror = worker.onmessageerror = fail
      worker.onmessage = event => finish(event.data)
      const { id, nucleus, target, database } = input
      worker.postMessage({ id, nucleus, target, database }, [database.buffer])
    } catch { fail() }
  }
}
addEventListener('message', connect)`

export function predictionFrame(hash: string) {
  const policy = `default-src 'none'; script-src 'sha256-${hash}'; worker-src blob:; connect-src 'none'; base-uri 'none'; form-action 'none'`
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><script>${bootstrap}</script>`
}
