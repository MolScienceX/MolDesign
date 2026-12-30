import { calculateFormula } from '../../ketcher/sessionChemistry'
import { createFormulaRegistry } from '../check/formulaRegistry'
import { authorizeSelectedFormula } from './formulaAccess'
import { documentStore as store } from './documentStore'

interface Observation {
  inputs: string[]
  wait?: Promise<void>
}

// The diagnostic host observes each calculation separately, including overlapping requests.
// The simulated caller only receives the result callback. It never receives the observation.
export function createFormulaProbe() {
  const observations = new WeakMap<AbortSignal, Observation>()
  const registry = createFormulaRegistry((permit: { signal: AbortSignal; observation: Observation }, task) => {
    const grant = authorizeSelectedFormula(permit.signal)
    if (grant) observations.set(task, permit.observation)
    return grant
  })
  registry.register(async (ket, task) => {
    const observation = observations.get(task)!
    observations.delete(task)
    observation.inputs.push(ket)
    const gross = await calculateFormula(store.editorSessions.get(store.activeTabId), ket)
    await observation.wait
    return gross
  })

  function request(mode: 'run' | 'hold' | 'expired', timeout?: number) {
    const permission = new AbortController()
    if (mode === 'expired') permission.abort()
    const results: { formula: string }[] = []
    let resume = () => {}
    const observation: Observation = { inputs: [] }
    if (mode === 'hold') observation.wait = new Promise<void>(resolve => { resume = resolve })
    const permit = { signal: permission.signal, observation }
    const task = registry.invoke('selection.formula', permit, value => results.push(value), timeout)
    return {
      count: observation.inputs.length, cancel: task.cancel, completion: task.completion,
      revoke: () => permission.abort(),
      async finish() {
        resume()
        await task.stopped
        return { status: await task.completion, inputs: observation.inputs, results }
      },
    }
  }

  let held: ReturnType<typeof request> | undefined
  function pending() {
    if (!held) throw new Error('No held formula request')
    return held
  }
  return {
    // Available only through the diagnostic renderer's existing selection probe.
    async previewNmr(nucleus: '1H' | '13C') {
      const { createSelectionNmrTrial, drawTrialResult } = await import('./nmrTrial')
      const trial = createSelectionNmrTrial()
      const results: import('./nmrTrial').SelectionPrediction[] = []
      const task = trial.start({ nucleus }, new AbortController().signal, result => results.push(result))
      const status = await task.completion
      await task.stopped
      if (status !== 'delivered' || results.length !== 1) throw new Error('NMR trial: ' + status)
      return { result: results[0], graphic: drawTrialResult(results[0]) }
    },
    state: () => ({
      revision: store.revision, dirty: store.dirty, saved: store.history.atSavePoint,
      undo: store.history.undoLength, redo: store.history.redoLength,
      plates: store.plateObjects.length, equipment: store.equipmentObjects.length,
    }),
    run: () => request('run').finish(),
    expired: () => request('expired').finish(),
    hold(timeout?: number) {
      if (held) throw new Error('A formula request is already held')
      held = request('hold', timeout)
      return held.count
    },
    cancel: () => pending().cancel(),
    revoke: () => pending().revoke(),
    completion: () => pending().completion,
    finish() {
      const task = pending()
      held = undefined
      return task.finish()
    },
  }
}
