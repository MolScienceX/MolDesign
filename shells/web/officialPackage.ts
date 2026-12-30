import type { PackageService, Status } from '../../shared/officialState'

// One host worker per tab. Plugin code still runs only in the opaque prediction frame.
let service: Worker | undefined
let nextId = 0
const pending = new Map<number, (reply?: Status) => void>()

function start() {
  const worker = new Worker(new URL('./officialPackage.worker.ts', import.meta.url), { type: 'module' })
  worker.onmessage = ({ data }) => pending.get(data.id)?.(data.status)
  worker.onerror = worker.onmessageerror = () => stop(worker)
  return worker
}

function stop(worker: Worker) {
  if (service !== worker) return
  service = undefined
  worker.terminate()
  for (const finish of pending.values()) finish()
}

export const officialPackage: PackageService = command => new Promise((resolve, reject) => {
  const worker = service ??= start()
  const id = ++nextId
  const timeout = window.setTimeout(() => stop(worker), 90000)
  pending.set(id, status => {
    window.clearTimeout(timeout)
    pending.delete(id)
    if (status) resolve(status)
    else reject(new Error('Package unavailable'))
  })
  try {
    worker.postMessage({ id, command, base: document.baseURI })
  } catch {
    pending.get(id)?.()
  }
})
