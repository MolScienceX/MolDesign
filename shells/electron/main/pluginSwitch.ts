import { preflight } from './pluginView'
import { manifest, type ArchivePin } from '../../../shared/officialArchive'
import { createManager, describe, type Registry, type RecordState, type Status } from '../../../shared/officialState'
import { acceptPolicy, inspectPackage, type Trust } from './pluginVerifier'

type Request = Parameters<ReturnType<typeof createManager>>[1] | { action: 'preview'; bytes: Uint8Array }
type Proposal = { owner: string; bytes: Buffer; token: string; confirmed: boolean; expires: number }

// Serialized by the application-wide IPC queue. Uncommitted candidates disappear on process exit.
export function desktopManager(pin: ArchivePin, store: Registry, root: Trust, host: string,
  bundled: () => Promise<Uint8Array | undefined>) {
  const legacy = createManager(pin, store)
  let pending: Proposal | undefined
  let boot = true
  let verified = ''
  let problem: string | undefined

  return async (owner: string, command: Request): Promise<Status> => {
    const { action } = command
    let state: RecordState = await store.state() ?? { mode: 'damaged', digest: '', holds: [], disabled: false }
    if (state.mode === 'removing' && !state.holds.length) {
      state.mode = 'removed'
      await store.commit(state, null)
    }
    let trust = root
    let recovery = false
    if (state.policy !== undefined || state.policySequence !== undefined) {
      try {
        const stored = acceptPolicy(Buffer.from(state.policy ?? '', 'base64'), root)
        if (state.policySequence !== undefined && stored.sequence !== state.policySequence) throw new Error('policy')
        trust = stored
      } catch {
        // A replaced backup key cannot authenticate the old notification.
        // Keep the last accepted counter, but never read key material from the untrusted bytes.
        recovery = true
        verified = ''
        trust = { backup: root.backup, sequence: state.policySequence }
        if (pending && pending.bytes.toString('latin1', 0, 8) !== 'MDKEY001') pending = undefined
      }
    }
    const decorate = (value: Status): Status => ({
      ...value, desktop: true, signedOnly: recovery || !!state.floor, problem: recovery ? 'policy' : problem,
      version: value.mode === 'removed' ? undefined : state.floor?.version ?? manifest.version,
      mode: recovery && value.mode !== 'removed' ? 'revoked' : pending?.confirmed ? 'waiting' : value.mode,
    })
    async function inspect(bytes: Uint8Array) {
      const release = await inspectPackage(bytes, trust, host, state.floor)
      if (state.revoked?.includes(release.pins.sha256)) throw new Error('revoked')
      return release
    }
    async function activate(bytes: Uint8Array) {
      const release = await inspect(bytes)
      if (state.floor?.digest === release.contentDigest && ['enabled', 'disabled'].includes(state.mode)) {
        const current = await store.read().catch(() => undefined)
        if (current && Buffer.from(bytes).equals(current)) {
          verified = release.contentDigest
          problem = undefined
          return
        }
      }
      preflight(release.files)
      const next: RecordState = { ...state, digest: release.pins.sha256,
        floor: { digest: release.contentDigest, sequence: release.sequence, version: release.version },
        mode: state.disabled ? 'disabled' : 'enabled' }
      // The disk implementation verifies the staged copy before replacing its state pointer.
      await store.commit(next, bytes)
      state = next
      verified = release.contentDigest
      problem = undefined
    }

    if (boot) {
      boot = false
      if (!recovery && !state.holds.length && !['removed', 'removing'].includes(state.mode)) {
        try {
          const media = await bundled()
          if (media) {
            const info = await inspect(media)
            if (!state.floor || info.sequence > state.floor.sequence) await activate(media)
          }
        } catch (error) {
          if (!(error instanceof Error && error.message === 'rollback')) problem = 'media'
        }
      }
    }
    if (recovery) {
      if (action === 'status' || action === 'check') return decorate(describe(state))
      if (!['preview', 'confirm', 'cancel', 'disconnect', 'release'].includes(action)) throw new Error('policy')
    }
    if (pending && !pending.confirmed && (pending.expires <= Date.now() ||
        (action === 'disconnect' && pending.owner === owner))) pending = undefined
    if (action === 'cancel') {
      if (pending?.owner === owner && !pending.confirmed) pending = undefined
      return decorate(describe(state))
    }
    if (command.action === 'preview') {
      if (state.mode === 'removing' || (pending && (pending.confirmed || pending.owner !== owner))) throw new Error('busy')
      pending = undefined
      const bytes = Buffer.from(command.bytes)
      const token = crypto.randomUUID()
      const policy = bytes.toString('latin1', 0, 8) === 'MDKEY001'
      if (recovery && !policy) throw new Error('policy')
      const info = policy ? { sequence: acceptPolicy(bytes, trust).sequence!, version: '', minHost: '', maxHost: '' }
        : await inspect(bytes)
      pending = { owner, bytes, token, confirmed: false, expires: Date.now() + 120000 }
      problem = undefined
      const { version, sequence, minHost, maxHost } = info
      return { ...decorate(describe(state)), preview: { token, version, sequence, minHost, maxHost, policy } }
    }
    if (command.action === 'confirm') {
      if (!pending || pending.owner !== owner || pending.token !== command.token || pending.confirmed) throw new Error('expired')
      if (pending.bytes.toString('latin1', 0, 8) === 'MDKEY001') {
        const updated = acceptPolicy(pending.bytes, trust)
        state.policy = pending.bytes.toString('base64')
        state.policySequence = updated.sequence
        state.revoked = [...new Set([...(state.revoked ?? []), ...updated.revoked ?? []])]
        if (state.mode !== 'removed' && state.mode !== 'removing') {
          if (state.revoked.includes(state.digest)) state.mode = 'revoked'
          else if (state.floor) {
            try {
              const current = await inspectPackage((await store.read())!, updated, host, state.floor)
              if (current.contentDigest !== state.floor.digest || current.pins.sha256 !== state.digest) throw new Error('conflict')
            } catch { state.mode = 'revoked' }
          }
        }
        await store.commit(state)
        recovery = false
        verified = ''
        pending = undefined
        return decorate(describe(state))
      }
      pending.confirmed = true
      if (state.holds.length) return decorate(describe(state))
    }
    if (state.mode === 'removed' && (action === 'status' || action === 'check')) return decorate(describe(state))
    if (action === 'remove' || action === 'revoke') pending = undefined
    if (pending?.confirmed && !state.holds.length) {
      const candidate = pending
      pending = undefined
      try { await activate(candidate.bytes) } catch (error) { problem = 'switch'; throw error }
      if (action === 'confirm') return decorate(describe(state))
    }
    if (pending?.confirmed && ['reserve', 'acquire', 'install', 'enable', 'disable'].includes(action)) {
      if (command.action !== 'acquire' || command.kind !== 'window' ||
        !state.holds.some(item => item.kind === 'window' && item.owner === owner && item.id === command.id)) throw new Error('busy')
    }
    if (action === 'install' && (state.floor || pending)) throw new Error('rollback')
    let result: Status
    if (!state.floor) {
      result = await legacy(owner, command)
    } else {
      const floor = state.floor
      const load = async () => {
        const release = await inspect((await store.read())!)
        if (release.contentDigest !== floor.digest || release.pins.sha256 !== state.digest) throw new Error('conflict')
        return release
      }
      // Never seed a signed installation from a legacy ZIP, even after a host downgrade.
      if (state.mode === 'revoked' && action !== 'release' && action !== 'disconnect' && action !== 'remove') {
        if (action !== 'status' && action !== 'check') throw new Error('revoked')
        return decorate(describe(state))
      }
      if (action === 'status' && (verified === floor.digest || ['removed', 'damaged'].includes(state.mode))) {
        return decorate(describe(state))
      }
      let checked: Awaited<ReturnType<typeof load>> | undefined
      if (!['removed', 'removing', 'damaged'].includes(state.mode) &&
          ['status', 'check', 'enable', 'acquire'].includes(action)) {
        try {
          checked = await load()
          verified = floor.digest
        } catch (error) {
          if (error instanceof Error && error.message.startsWith('compatibility')) {
            problem = 'compatibility'
            if (action !== 'status' && action !== 'check') throw error
            return decorate({ ...describe(state), mode: 'damaged' })
          }
          state.mode = 'damaged'
          await store.commit(state)
          if (action !== 'status' && action !== 'check') throw new Error('damaged')
          return decorate(describe(state))
        }
      }
      const current = checked
      const manager = createManager(current?.pins ?? { ...pin, sha256: state.digest }, store,
        async () => (current ?? await load()).files)
      result = await manager(owner, command)
      if (current && command.action === 'acquire') {
        const { version, engineVersion, libraryVersion, pins } = current
        result.release = { version, engineVersion, libraryVersion,
          databaseSha256: pins.members[manifest.libraries[command.nucleus === '13C' ? '13C' : '1H']].sha256 }
      }
    }
    if (pending?.confirmed && !Object.values(result.counts).some(Boolean)) {
      state = (await store.state())!
      const candidate = pending
      pending = undefined
      try { await activate(candidate.bytes); result = describe(state) }
      catch { problem = 'switch' }
    }
    return decorate(result)
  }
}
