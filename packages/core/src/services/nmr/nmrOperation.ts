import type { PackageService } from '../../../../../shared/officialState'
import type { TrialLinks, TrialSource } from '../../../../plugin-sdk/src'
import type { FormulaGrant } from '../check/formulaRegistry'

export type Nucleus = '1H' | '13C'

// Only the host's projection. Signal and parameter details travel back to
// the matching package; the host does not implement the provider's algorithm.
export interface NmrTrialResult {
  snapshotId: string
  links: TrialLinks
  prediction: {
    nucleus: '1H' | '13C'
    displayMolfile: string
    signals: readonly { integral: number }[]
    meta: { engine: string; engineVersion: string; dbVersion: string }
  }
  source: TrialSource & { unit: 'ppm'; maxSphere: number; thresholds: unknown }
}

interface Host {
  failed?(error: unknown): void
  authorize(permission: AbortSignal): FormulaGrant | null
  convert(ket: string): Promise<string>
}

interface Operation {
  lookup(): { readonly id: string } | undefined
  start(input: unknown, permission: AbortSignal, deliver: (value: NmrTrialResult) => void,
    progress?: (percent: number) => void, timeoutMs?: number): {
    completion: Promise<string>
    stopped: Promise<void>
    cancel(): void
  }
}

type Factory = (host: Host) => Operation
let connected: Factory | undefined

// Wired once by each application entry point, before any page is mounted.
// There is no manifest lookup, dynamic module path or public registration API.
let current: PackageService | undefined

export function officialPackage(...args: Parameters<PackageService>) {
  if (!current) return Promise.reject(new Error('Package unavailable'))
  return current(...args)
}

export function connectNmr(factory: Factory, service: PackageService) {
  if (connected) throw new Error('NMR already connected')
  connected = factory
  current = service
}

export function createNmrTrial(host: Host) {
  if (!connected) throw new Error('NMR unavailable')
  return connected(host)
}
