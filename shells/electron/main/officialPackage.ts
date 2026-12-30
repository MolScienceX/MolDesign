import { offerView } from './pluginView'
import { app, dialog, type WebContents } from 'electron'
import path from 'node:path'
import { open, readdir, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { archiveName, type ArchivePin } from '../../../shared/officialArchive'
import { desktopManager } from './pluginSwitch'
import { initialTrust } from './pluginVerifier'
import type { Registry, RecordState, Command } from '../../../shared/officialState'

declare const __OFFICIAL_PACKAGE__: ArchivePin
const folder = () => path.join(app.getPath('userData'), 'MolSpect-NMR-offline')
const local = (name: string) => path.join(folder(), name)
const media = () => app.isPackaged ? path.join(process.resourcesPath, archiveName) : path.resolve(__dirname, '../renderer', archiveName)
// Linux package resources are shared and can be read-only. Only the Windows
// installer supplies disposable media. Uninstall still removes the local copy.
const disposableMedia = () => app.isPackaged && process.platform === 'win32'
const session = crypto.randomUUID()
const owners = new Map<WebContents, string>()
let queue: Promise<unknown> = Promise.resolve()

async function atomic(name: string, content: string | Uint8Array) {
  await writeFile(local(name + '.next'), content, { flush: true })
  await rename(local(name + '.next'), local(name))
}

const signedName = 'MolSpect-NMR-offline.mdpkg'
function currentFile(state?: RecordState) {
  if (!state?.floor) return archiveName
  if (!/^[0-9a-f]{64}$/.test(state.floor.digest)) throw new Error('Invalid state')
  return state.floor.digest + '.mdpkg'
}
async function readPackage(file: string) {
  const handle = await open(file, 'r')
  try {
    const stat = await handle.stat()
    if (!stat.isFile() || stat.size > 64 * 1024 * 1024 + 65616) throw new Error('size')
    const bytes = Buffer.alloc(stat.size)
    let offset = 0
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset)
      if (!bytesRead) throw new Error('size')
      offset += bytesRead
    }
    if ((await handle.stat()).size !== bytes.length) throw new Error('size')
    return bytes
  } finally { await handle.close() }
}
async function cleanup(keep?: string) {
  for (const name of await readdir(folder())) {
    if (name !== keep && (name === 'state.json.next' || name === archiveName || name === archiveName + '.next' ||
      /^[0-9a-f]{64}\.mdpkg(?:\.next)?$/.test(name))) await rm(local(name), { force: true })
  }
}

const disk: Registry = {
  async state() {
    try {
      const state: RecordState = JSON.parse(await readFile(local('state.json'), 'utf8'))
      state.holds = state.holds.filter(item => item.owner.startsWith(session + ':'))
      return state
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
  },
  read: async () => readPackage(local(currentFile(await disk.state()))),
  seed: () => readFile(media()),
  async commit(state, contents) {
    await mkdir(folder(), { recursive: true })
    if (contents) {
      const target = currentFile(state)
      await atomic(target, contents)
      if (!(await readPackage(local(target))).equals(contents)) throw new Error('write')
    }
    if (contents === null) {
      await atomic('state.json', JSON.stringify({ ...state, mode: 'removing' }))
      await cleanup()
      if (disposableMedia()) {
        await rm(media(), { force: true })
        await rm(path.join(process.resourcesPath, signedName), { force: true })
      }
    }
    await atomic('state.json', JSON.stringify(state))
    if (contents) await cleanup(currentFile(state)).catch(() => {})
    if (contents && disposableMedia()) await rm(media(), { force: true }).catch(() => {})
  },
}
const execute = desktopManager(__OFFICIAL_PACKAGE__, disk, initialTrust(), app.getVersion(), async () => {
  try { return await readPackage(path.join(path.dirname(media()), signedName)) }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
})
let recovered = false
function serialize(owner: string, command: Parameters<typeof execute>[1]) {
  const work = queue.then(async () => {
    // The last atomic state pointer is authoritative, including after uninstall.
    if (!recovered) {
      const state = await disk.state()
      try { await cleanup(state && state.mode !== 'removed' ? currentFile(state) : undefined) }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
      recovered = true
    }
    return execute(owner, command)
  })
  queue = work.catch(() => {})
  return work
}

// Retain an admitted write until its filesystem operation settles, even
// if the renderer disappears before it can acknowledge completion.
const writes = new Map<WebContents, Set<Promise<unknown>>>()
export async function trackOutput<T>(client: WebContents, work: Promise<T>) {
  const pending = writes.get(client) ?? new Set()
  writes.set(client, pending)
  pending.add(work)
  try { return await work } finally {
    pending.delete(work)
    if (!pending.size) writes.delete(client)
  }
}
function identify(client: WebContents) {
  const existing = owners.get(client)
  if (existing) return existing
  const owner = session + ':' + crypto.randomUUID()
  owners.set(client, owner)
  const end = () => {
    if (owners.get(client) !== owner) return
    owners.delete(client)
    void Promise.allSettled(writes.get(client) ?? []).then(() => serialize(owner, { action: 'disconnect' })).catch(() => {})
  }
  client.once('destroyed', end)
  client.once('render-process-gone', end)
  client.once('did-start-navigation', (_event, _url, inPlace, main) => { if (main && !inPlace) end() })
  return owner
}

export function packageCommand(client: WebContents, raw: unknown, canManage: boolean) {
  if (!raw || typeof raw !== 'object') throw new Error('Invalid command')
  const command = raw as Command
  const allowed = ['status', 'reserve', 'acquire', 'release', 'current']
  if (canManage) allowed.push('choose', 'confirm', 'cancel', 'enable', 'disable', 'install', 'remove', 'revoke')
  if (!allowed.includes(command.action) ||
    ('id' in command && typeof command.id !== 'string') ||
    (command.action === 'install' && (!(command.bytes instanceof Uint8Array) || command.bytes.byteLength !== __OFFICIAL_PACKAGE__.size))) {
    throw new Error('Invalid package request')
  }
  const owner = identify(client)
  if (command.action === 'choose') {
    return dialog.showOpenDialog({ properties: ['openFile'], filters: [
      { name: 'MolSpect-NMR-offline', extensions: ['mdpkg', 'mdkeys'] },
    ] }).then(async selection => {
      if (selection.canceled) return serialize(owner, { action: 'cancel' })
      const bytes = await readPackage(selection.filePaths[0])
      if (owners.get(client) !== owner) throw new Error('expired')
      return serialize(owner, { action: 'preview', bytes })
    })
  }
  return serialize(owner, command).then(status => {
    if (status.page && status.release) {
      status.viewUrl = offerView(status.page)
      delete status.page
    }
    return status
  })
}
