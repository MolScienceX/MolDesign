import { verifyArchive, type ArchivePin } from './officialArchive'

export type Hold = 'calculation' | 'window' | 'export'
export type Mode = 'enabled' | 'disabled' | 'removing' | 'removed' | 'damaged' | 'revoked' | 'waiting'
export type Command =
  | { action: 'status' | 'enable' | 'disable' | 'remove' | 'revoke' }
  | { action: 'choose' | 'cancel' }
  | { action: 'reserve'; id: string }
  | { action: 'confirm'; token: string }
  | { action: 'install'; bytes: Uint8Array }
  | { action: 'acquire'; id: string; kind: Hold; nucleus?: '1H' | '13C' }
  | { action: 'release' | 'current'; id: string }

export interface Status {
  mode: Mode
  version?: string
  desktop?: boolean
  signedOnly?: boolean
  problem?: string
  preview?: { token: string; version: string; minHost: string; maxHost: string; sequence: number; policy?: boolean }
  release?: { version: string; engineVersion: string; libraryVersion: string; databaseSha256: string }
  counts: Record<Hold, number>
  viewUrl?: string
  page?: string
  worker?: Uint8Array
  database?: Uint8Array
  engineSha256?: string
}
export type PackageService = (command: Command) => Promise<Status>
export interface RecordState {
  digest: string
  floor?: { sequence: number; digest: string; version: string }
  policy?: string
  policySequence?: number
  revoked?: string[]
  mode: Mode
  disabled: boolean
  holds: { owner: string; id: string; kind: Hold }[]
}
export interface Registry {
  state(): Promise<RecordState | undefined>
  read(): Promise<Uint8Array | undefined>
  seed(): Promise<Uint8Array>
  // One transaction. undefined preserves the installed archive, null removes it.
  commit(next: RecordState, contents?: Uint8Array | null): Promise<void>
}
type Internal = Command | { action: 'disconnect' | 'check' }

export function describe(state: RecordState): Status {
  const counts = { calculation: 0, window: 0, export: 0 }
  for (const entry of state.holds) counts[entry.kind]++
  return { mode: state.mode, counts }
}

function unavailable(): never { throw new Error('Official package unavailable') }

// Run inside the shell's application-wide lock. A stale process cannot
// release another window's lease or switch to its own build while in use.
export function createManager(pin: ArchivePin, store: Registry, readVerified?: () => ReturnType<typeof verifyArchive>) {
  let checked = false
  return async (owner: string, command: Internal): Promise<Status> => {
    const state: RecordState = await store.state() ?? { mode: 'damaged', disabled: false, digest: '', holds: [] }
    const { action } = command
    async function replace(source: Uint8Array, disabled: boolean) {
      if (state.holds.length || state.mode === 'revoked' || state.mode === 'removing') unavailable()
      const bytes = new Uint8Array(source)
      await verifyArchive(bytes, pin)
      Object.assign(state, { digest: pin.sha256, mode: disabled ? 'disabled' : 'enabled', disabled })
      await store.commit(state, bytes)
      checked = true
    }
    async function verify() {
      try {
        return readVerified ? await readVerified() : await verifyArchive(await store.read() ?? unavailable(), pin)
      } catch (error) {
        state.mode = 'damaged'
        await store.commit(state)
        throw error
      }
    }
    if (state.mode === 'removing' && !state.holds.length) {
      state.mode = 'removed'
      await store.commit(state, null)
    }
    if (command.action === 'release' || command.action === 'disconnect') {
      state.holds = state.holds.filter(lease => lease.owner !== owner ||
        (command.action === 'release' && lease.id !== command.id))
      if (state.mode === 'removing' && !state.holds.length) state.mode = 'removed'
      if (state.digest) await store.commit(state, state.mode === 'removed' ? null : undefined)
      return describe(state)
    }
    // A revocation survives both reinstallation of the same bytes and a
    // rollback. Only a different archive pinned by the application can run.
    const revoked = state.revoked ??= []
    if (state.mode === 'revoked' && !revoked.includes(state.digest)) revoked.push(state.digest)
    if (revoked.includes(pin.sha256)) {
      if (action !== 'status' && action !== 'check') unavailable()
      return { ...describe(state), mode: 'revoked' }
    }
    if (state.mode === 'revoked') {
      if (state.holds.length || checked) {
        if (action !== 'status' && action !== 'check') unavailable()
        return { ...describe(state), mode: 'waiting' }
      }
      if (action !== 'status' && action !== 'check') unavailable()
      state.mode = 'disabled'
      await replace(await store.seed(), state.disabled)
    }
    if (action === 'revoke') {
      if (state.digest !== pin.sha256 || state.mode === 'removed' || state.mode === 'removing') unavailable()
      revoked.push(state.digest)
      state.mode = 'revoked'
      await store.commit(state)
      return describe(state)
    }
    if (action === 'remove') {
      state.mode = state.holds.length ? 'removing' : 'removed'
      await store.commit(state, state.holds.length ? undefined : null)
      return describe(state)
    }
    if (command.action === 'install') {
      await replace(command.bytes, state.mode !== 'removed' && state.disabled)
      return describe(state)
    }
    if (command.action === 'current') {
      if (state.digest !== pin.sha256 || !['enabled', 'disabled', 'removing'].includes(state.mode) ||
        !state.holds.some(item => item.owner === owner && item.id === command.id)) unavailable()
      return describe(state)
    }
    if (['revoked', 'removed', 'removing'].includes(state.mode)) {
      if (action !== 'status' && action !== 'check') unavailable()
      return describe(state)
    }
    if (state.digest !== pin.sha256) {
      if (state.holds.length || checked) {
        if (action !== 'status' && action !== 'check') unavailable()
        return { ...describe(state), mode: 'waiting' }
      }
      await replace(await store.seed(), state.disabled)
    }
    if (action === 'status' || action === 'check') {
      if ((!checked || action === 'check') && state.mode !== 'damaged') {
        try { await verify(); checked = true } catch { return describe(state) }
      }
      return describe(state)
    }
    if (action === 'enable' || action === 'disable') {
      if (action === 'enable') await verify()
      state.disabled = action === 'disable'
      state.mode = state.disabled ? 'disabled' : 'enabled'
      await store.commit(state)
      return describe(state)
    }
    if (command.action === 'reserve') {
      if (state.mode !== 'enabled' || !command.id || command.id.length > 128 ||
        state.holds.some(item => item.owner === owner && item.id === command.id)) unavailable()
      state.holds.push({ owner, id: command.id, kind: 'window' })
      await store.commit(state)
      return describe(state)
    }
    if (command.action !== 'acquire' || state.mode !== 'enabled') unavailable()
    const { id, kind, nucleus } = command
    const existing = state.holds.find(item => item.owner === owner && item.id === id)
    if (!id || id.length > 128 || !['calculation', 'window', 'export'].includes(kind) ||
      (existing && (existing.kind !== 'window' || kind !== 'window'))) unavailable()
    const files = kind === 'export' ? undefined : await verify()
    checked = true
    if (!existing) state.holds.push({ owner, id, kind })
    await store.commit(state)
    const status = describe(state)
    if (files && kind === 'window') status.page = new TextDecoder().decode(files['molspect.html'])
    if (files && kind === 'calculation') {
      status.worker = files['predict.js']
      status.engineSha256 = pin.members['predict.js'].sha256
      status.database = files[nucleus === '13C' ? 'c13.hose.json' : 'h1.hose.json']
    }
    return status
  }
}
