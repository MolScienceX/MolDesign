import { openPredictionFrame } from './predictionTransport'
import type { PackageService } from '../../../../shared/officialState'
import { checkNmrBinding } from './nmrBinding'
import { defineTrialProvider } from '../../../plugin-sdk/src'
import type { TrialMolecule } from '../../../plugin-sdk/src'
import type { Nucleus } from '../services/nmr/nmrOperation'
import type { TrialLinks, TrialSource, TrialTask } from '../../../plugin-sdk/src'
import { createProjectedRegistry, type FormulaGrant } from '../services/check/formulaRegistry'

// Only the host dispatches. All provider code lives in a dedicated worker.
const release = Object.freeze({
  id: 'org.moldesign.molspect-nmr-offline', version: '0.1.0-trial.1',
  engine: 'hose-local', engineVersion: '0.2.1', libraryVersion: 'nmrshiftdb2-20260315-union',
})
interface Input {
  target: TrialMolecule
  nucleus: Nucleus
  program: Uint8Array<ArrayBuffer>
  database: Uint8Array<ArrayBuffer>
}
interface NmrPrediction {
  nucleus: Nucleus
  displayMolfile: string
  signals: {
    id: string; delta: number | null; tier: 1 | 2 | 3; sphere: number; atomIndices: number[]; integral: number
    stat: { median: number; std: number; min: number; max: number; ncs: number } | null
    labile?: boolean; attachedTo?: number
  }[]
  meta: { engine: string; engineVersion: string; dbVersion: string; predictedAt: string }
}
interface Computed {
  packageVersion?: string
  prediction: NmrPrediction
  links: TrialLinks
  unit: 'ppm'
  maxSphere: number
  thresholds: Record<'green' | 'yellow', { minSphere: number; minNcs: number; maxStd: number }>
}

let sequence = 0

function dispatch(input: Input, task: TrialTask): Promise<Computed> {
  return new Promise((resolve, reject) => {
    let unsubscribe: (() => void) | undefined
    let closed = false
    const close = () => {
      closed = true
      unsubscribe?.()
      sandbox.close()
    }
    const fail = () => {
      if (closed) return
      close()
      reject(new Error('Prediction sandbox unavailable'))
    }
    const sandbox = openPredictionFrame(fail)
    const child = sandbox.port
    const id = ++sequence
    child.addEventListener('message', ({ data }) => {
      if (closed) return
      if (data?.id !== id) return fail()
      if (typeof data.error === 'string') { close(); reject(new Error(data.error)); return }
      if (!data?.prediction) return fail()
      close()
      resolve(data)
    })
    child.start()
    child.onmessageerror = fail
    try {
      unsubscribe = task.onCancel?.(fail)
      task.checkCancelled()
      child.postMessage({ ...input, id, kind: 'predict' }, [input.program.buffer, input.database.buffer])
    } catch { fail() }
  })
}

export const officialNmr = defineTrialProvider<Input, Computed>({
  id: 'nmr.predict', version: '1', input: 'selected-molecule-mol',
  output: ['snapshotId', 'prediction', 'source', 'links'], effect: 'read-only', environment: 'local',
  execution: 'no-page', authorization: 'one-selection-once',
}, async (input, task) => {
  task.checkCancelled()
  task.reportProgress(50)
  task.checkCancelled()
  const result = await dispatch(input, task)
  task.checkCancelled()
  task.reportProgress(100)
  return result
})

const libraries = {
  '1H': { file: 'h1.hose.json', sha256: '0baa518705eca10385b3e1dad1ac59012adb90408a7f30822503de6db0bebfd3' },
  '13C': { file: 'c13.hose.json', sha256: '8428d66cb34b6d0c027e17823ad4277afe9a2bc163fa6f957b4c617b1f91bc63' },
} as const

interface Host {
  failed?(error: unknown): void
  authorize(permission: AbortSignal): FormulaGrant | null
  convert(ket: string): Promise<string>
  service: PackageService
}

interface Request {
  permission: AbortSignal
  nucleus: Nucleus
  progress(percent: number): void
}

export interface NmrTrialResult {
  snapshotId: string
  links: TrialLinks
  prediction: NmrPrediction
  source: TrialSource & Pick<Awaited<ReturnType<typeof officialNmr.run>>, 'unit' | 'maxSphere' | 'thresholds'>
}

function context(signal: AbortSignal, request: Request): TrialTask {
  return Object.freeze({
    checkCancelled() { signal.throwIfAborted() },
    onCancel(listener: () => void) {
      signal.addEventListener('abort', listener, { once: true })
      return () => signal.removeEventListener('abort', listener)
    },
    reportProgress(percent: number) {
      if (!signal.aborted && Number.isFinite(percent) && percent >= 0 && percent <= 100) request.progress(percent)
    },
  })
}

async function calculate(host: Host, ket: string, signal: AbortSignal, request: Request): Promise<NmrTrialResult> {
  const { nucleus } = request
  const task = context(signal, request)
  const mol = await host.convert(ket)
  task.checkCancelled()
  const counts = mol.split(/\r?\n/, 4)[3]
  const count = Number(counts?.slice(0, 3))
  if (!counts?.endsWith('V2000') || !Number.isInteger(count) || count < 1) throw new Error('Invalid target')
  const target = { snapshotId: crypto.randomUUID(), mol, atomIds: Array.from({ length: count }, (_, i) => 'a' + i) }
  const resource = libraries[nucleus]
  task.reportProgress(10)
  task.checkCancelled()
  const id = crypto.randomUUID()
  const claim = await host.service({ action: 'acquire', id, kind: 'calculation', nucleus })
  try {
    const { worker, database: data, engineSha256 } = claim
    if (!worker || !data || !engineSha256) throw new Error('Missing package resource')
    const database = new Uint8Array(data)
    task.checkCancelled()
    const digest = await crypto.subtle.digest('SHA-256', database)
    const sha256 = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('')
    const loaded = claim.release ?? release
    if (sha256 !== (claim.release?.databaseSha256 ?? resource.sha256)) throw new Error('Unexpected library')
    const { packageVersion, prediction, links, unit, maxSphere, thresholds } = await officialNmr.run({ target, database, nucleus, program: new Uint8Array(worker) }, task)
    task.checkCancelled()
    const { engine, engineVersion, dbVersion } = prediction.meta
    if (prediction.nucleus !== nucleus || unit !== 'ppm' || engine !== release.engine ||
        (claim.release && packageVersion !== loaded.version) ||
        engineVersion !== loaded.engineVersion || dbVersion !== loaded.libraryVersion) throw new Error('Incompatible result')
    checkNmrBinding(target, { prediction, links })
    const source = {
      packageId: release.id, packageVersion: loaded.version, engine, engineVersion, engineSha256,
      library: { version: dbVersion, sha256 }, unit, maxSphere, thresholds,
    }
    await host.service({ action: 'current', id })
    task.checkCancelled()
    return { snapshotId: target.snapshotId, prediction, source, links }
  } finally {
    await host.service({ action: 'release', id })
  }
}

// Never freeze a shared engine object, a database statistic or a provider's default parameters.
function immutableResult(raw: NmrTrialResult) {
  const copy = structuredClone(raw)
  function freeze(value: unknown) {
    if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return
    Object.freeze(value)
    for (const child of Object.values(value)) freeze(child)
  }
  freeze(copy)
  return copy
}

export function createNmrTrial(host: Host, candidate: typeof officialNmr = officialNmr) {
  const registry = createProjectedRegistry<Request, NmrTrialResult, NmrTrialResult>(
    ({ snapshotId, prediction, source, links }) => immutableResult({ snapshotId, prediction, source, links }))
  const id = 'nmr.predict'
  if (candidate === officialNmr && release.id === 'org.moldesign.molspect-nmr-offline'
      && candidate.description.id === id && candidate.description.version === '1') {
    registry.register(candidate.description, request => host.authorize(request.permission),
      (ket, signal, request) => calculate(host, ket, signal, request).catch(error => { host.failed?.(error); throw error }))
  }
  return {
    lookup: () => registry.lookup(id),
    start(input: unknown, permission: AbortSignal, deliver: (result: NmrTrialResult) => void,
      progress: (percent: number) => void = () => {}, timeoutMs?: number) {
      const nucleus = input && typeof input === 'object' && Object.hasOwn(input, 'nucleus')
        && Reflect.ownKeys(input).length === 1 ? Reflect.get(input, 'nucleus') : null
      if ((nucleus !== '1H' && nucleus !== '13C') || permission.aborted) {
        return { completion: Promise.resolve('denied' as const), stopped: Promise.resolve(), cancel() {} }
      }
      return registry.invoke(id, { permission, nucleus, progress }, deliver, timeoutMs)
    },
  }
}
