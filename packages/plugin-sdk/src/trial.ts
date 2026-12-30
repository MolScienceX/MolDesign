/** @experimental 试行。不承诺兼容。 */
export const trialStatus = 'experimental' as const

export interface TrialFunction {
  readonly id: string
  readonly version: string
  readonly input: string
  readonly output: readonly string[]
  readonly effect: 'read-only'
  readonly environment: 'local'
  readonly execution: 'no-page'
  readonly authorization: 'one-selection-once'
}

export interface TrialTask {
  checkCancelled(): void
  onCancel?(listener: () => void): () => void
  reportProgress(percent: number): void
}

export interface TrialMolecule {
  readonly snapshotId: string
  readonly mol: string
  /** Local to this exact MOL, never document IDs. */
  readonly atomIds: readonly string[]
}

export interface TrialSource {
  readonly packageId: string
  readonly packageVersion: string
  readonly engine: string
  readonly engineVersion: string
  readonly engineSha256: string
  readonly library: { readonly version: string; readonly sha256: string }
}

/** Pure declaration helper. The host alone decides admission and grants. */
export function defineTrialProvider<Input, Output>(spec: TrialFunction,
  run: (input: Input, task: TrialTask) => Promise<Output>) {
  const description = Object.freeze({ ...spec, output: Object.freeze([...spec.output]) })
  return Object.freeze({ description, run })
}
