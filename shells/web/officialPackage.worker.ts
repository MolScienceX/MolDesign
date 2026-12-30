import { archiveName, type ArchivePin } from '../../shared/officialArchive'
import { createManager, type PackageService, type RecordState, type Registry } from '../../shared/officialState'

declare const __OFFICIAL_PACKAGE__: ArchivePin
const key = 'moldesign.molspect.v1'
const owner = key + ':' + crypto.randomUUID()
let database: Promise<IDBDatabase> | undefined

function open() {
  return database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(key, 1)
    request.onupgradeneeded = () => request.result.createObjectStore('package')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}
async function read<T>(name: string) {
  const db = await open()
  return new Promise<T | undefined>((resolve, reject) => {
    const request = db.transaction('package').objectStore('package').get(name)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

const local: Registry = {
  state: () => read<RecordState>('state'),
  read: () => read<Uint8Array>('archive'),
  async seed() {
    const response = await fetch(new URL(archiveName, pageUrl), { cache: 'no-store', redirect: 'error' })
    if (!response.ok) throw new Error('Package unavailable')
    return new Uint8Array(await response.arrayBuffer())
  },
  async commit(state, contents) {
    const db = await open()
    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction('package', 'readwrite')
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error)
      const store = tx.objectStore('package')
      if (contents === null) store.delete('archive')
      else if (contents) store.put(contents, 'archive')
      store.put(state, 'state')
    })
  },
}
const execute = createManager(__OFFICIAL_PACKAGE__, local)
let alive: Promise<void> | undefined

// The browser releases this lock on tab or renderer death. A background
// tab keeps its holds regardless of timer throttling or network access.
function register() {
  return alive ??= new Promise<void>((resolve, reject) => {
    void navigator.locks.request(owner, () => {
      resolve()
      return new Promise<void>(() => {})
    }).catch(reject)
  })
}

const officialPackage: PackageService = async command => {
  await register()
  return navigator.locks.request(key, async () => {
    const state = await local.state()
    if (state?.holds.length) {
      const locks = await navigator.locks.query()
      const owners = new Set(locks.held?.map(lock => lock.name))
      for (const id of new Set(state.holds.map(entry => entry.owner))) {
        if (!owners.has(id)) await execute(id, { action: 'disconnect' })
      }
    }
    return execute(owner, command)
  })
}

let pageUrl: string
async function handle(event: MessageEvent) {
  const { id, command, base } = event.data
  try {
    // Production workers live under assets/, the ZIP lives beside index.html.
    pageUrl ??= base
    const status = await officialPackage(command)
    const transfer: Transferable[] = []
    if (status.database) transfer.push(status.database.buffer as ArrayBuffer)
    if (status.worker) transfer.push(status.worker.buffer as ArrayBuffer)
    postMessage({ id, status }, { transfer })
  } catch {
    postMessage({ id, failed: true })
  }
}

addEventListener('message', (event: MessageEvent) => { void handle(event) })
