import type { DocumentStyle } from '../../../../../shared/preferences'
import { renderTrialGraphic } from '../../ketcher/trialGraphic'
import { editorService } from '../../ketcher/editorService'
import { createNmrTrial, type NmrTrialResult } from '../nmr/nmrOperation'
import { authorizeSelectedFormula } from './formulaAccess'
import { documentStore } from './documentStore'

export type SelectionPrediction = NmrTrialResult & { readonly style: Readonly<DocumentStyle> }

// The style belongs to the host. Capture it at invocation, never read the active tab at display time.
export function createSelectionNmrTrial() {
  const trial = createNmrTrial({
    authorize: authorizeSelectedFormula,
    convert: ket => editorService.getMolfileFromKet(ket, 'v2000'),
  })
  return {
    lookup: trial.lookup,
    start(input: unknown, permission: AbortSignal, deliver: (result: SelectionPrediction) => void,
      progress?: (percent: number) => void, timeoutMs?: number) {
      const style = Object.freeze({ ...documentStore.documentStyle })
      return trial.start(input, permission, result => deliver(Object.freeze({ ...result, style })), progress, timeoutMs)
    },
  }
}

export function drawTrialResult({ prediction, links, snapshotId, style }: SelectionPrediction) {
  if (links.structureId !== 'result-' + prediction.nucleus) throw new Error('Mismatched result')
  return renderTrialGraphic(prediction.displayMolfile, links, snapshotId, style)
}
