import { createNmrTrial, type NmrTrialResult } from '../../services/nmr/nmrOperation'
import { drawTrialResult } from '../../services/document/nmrTrial'
import { enqueue, recordTransport } from '../../services/nmr/nmrService'


// Each retry is authorized for this frozen MOL only. The document may have changed
// or closed. Never consult the active editor, including during queued execution.
export function predictSnapshot(nucleus: '1H' | '13C', mol: string, options: Record<string, unknown> = {}) {
  return enqueue(async () => {
    let failure: unknown
    let result: NmrTrialResult | undefined
    // The shared read-only registry calls its bounded input 'ket'. Use an
    // opaque key for preconverted targets, never pass a MOL as if it were KET.
    const key = crypto.randomUUID()
    const permission = new AbortController()
    const trial = createNmrTrial({
      authorize: signal => signal === permission.signal ? {
        ket: key, signal, current: () => !signal.aborted, release: () => permission.abort(),
      } : null,
      convert: async value => {
        if (value !== key) throw new Error('Invalid snapshot')
        return mol
      },
      failed: reason => { failure = reason },
    })
    const task = trial.start({ nucleus }, permission.signal, value => { result = value })
    const status = await task.completion
    if (!result || status !== 'delivered') throw failure ?? new Error(status)
    recordTransport('worker')
    const { prediction, snapshotId, source } = result
    const graphic = drawTrialResult({ ...result, style: options })
    // No document, original/local atom mapping, MOL, KET or file references.
    return { prediction: { nucleus, signals: prediction.signals, meta: prediction.meta }, source, graphic, snapshotId }
  })
}
export type ViewData = Awaited<ReturnType<typeof predictSnapshot>>
