import { defineTrialProvider } from '../plugin-sdk/src'
import { compute, type Input } from './compute'
export { release } from './compute'

type Computed = Awaited<ReturnType<typeof compute>>

export const officialNmr = defineTrialProvider<Input, Computed>({
  id: 'nmr.predict', version: '1', input: 'selected-molecule-mol',
  output: ['snapshotId', 'prediction', 'source', 'links'], effect: 'read-only', environment: 'local',
  execution: 'no-page', authorization: 'one-selection-once',
}, async (input, task) => {
  task.checkCancelled()
  task.reportProgress(50)
  task.checkCancelled()
  const result = await compute(input)
  task.checkCancelled()
  task.reportProgress(100)
  return result
})

export type { NmrPrediction, Nucleus } from './src'

export type { Input, Computed }
