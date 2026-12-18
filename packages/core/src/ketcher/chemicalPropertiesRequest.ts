import type { Ketcher } from 'ketcher-core'
import { getIsotopeTarget, type IsotopeTargetResult } from './isotopeTarget'
import { getIsotopeComposition, type CompositionReason, type IsotopeCompositionResult } from './isotopeComposition'
import { calculateIsotopeDistribution, type IsotopeDistributionResult } from '../services/check/isotopeDistribution'

export interface ChemicalPropertiesContext {
  readonly tabId: string
  // Use the document lifetime identity (draftId), not the nullable ID embedded in a saved file.
  readonly documentId: string
  readonly revision: number
  readonly session: object
  readonly signal: AbortSignal
  readonly ketcher: Pick<Ketcher, 'editor' | 'structService'>
}

export interface BasicChemicalProperties {
  readonly gross: string
  readonly 'molecular-weight': string | number
  readonly 'monoisotopic-mass': string | number
  readonly 'mass-composition': string
}

type TargetSnapshot = Extract<IsotopeTargetResult, { ket: string }>
type Source = Pick<IsotopeTargetResult, 'origin' | 'selection' | 'componentCount'>
export type ChemicalPropertiesReason = 'editor-unavailable' | 'empty-structure'
  | 'single-molecule-partial-selection' | 'molecule-selection-required' | 'multiple-molecules-selected'
  | 'unsupported-selection' | 'stale-selection' | 'unsupported-composition' | 'invalid-structure'
  | 'properties-unavailable' | 'composition-unavailable'
export type ChemicalPropertiesDistribution = Extract<IsotopeDistributionResult, { status: 'ok' }>
  | { readonly status: 'unavailable'; readonly reason: Exclude<IsotopeDistributionResult['status'], 'ok'> }
export type ChemicalPropertiesState = {
  readonly status: 'idle'
  readonly reason: 'cancelled' | 'source-changed' | 'closed'
} | {
  readonly status: 'loading'
  readonly requestId: number
  readonly target: TargetSnapshot
} | {
  readonly status: 'unavailable'
  readonly requestId: number
  readonly reason: ChemicalPropertiesReason
  readonly compositionReason?: CompositionReason
  readonly source?: Source
} | {
  readonly status: 'ready'
  readonly requestId: number
  readonly target: TargetSnapshot
  readonly properties: BasicChemicalProperties
  readonly composition: Extract<IsotopeCompositionResult, { kind: 'known' }>
  readonly distribution: ChemicalPropertiesDistribution
}
export interface ChemicalPropertiesRequestOptions {
  readCurrent(): ChemicalPropertiesContext | null
  // Notify every source transition: final equality alone cannot detect an A → B → A round trip.
  subscribeInvalidation(listener: () => void): () => void
  onState(state: ChemicalPropertiesState): void
}
export interface ChemicalPropertiesCompletion {
  readonly status: 'committed' | 'discarded'
  readonly requestId: number
}

function targetReason(target: IsotopeTargetResult): ChemicalPropertiesReason {
  switch (target.status) {
    case 'empty': return 'empty-structure'
    case 'partial-selection': return target.componentCount === 1 ? 'single-molecule-partial-selection' : 'molecule-selection-required'
    case 'selection-required': return 'molecule-selection-required'
    case 'multiple-selection': return 'multiple-molecules-selected'
    case 'ready': return 'properties-unavailable'
    default: return target.status
  }
}

function basicProperties(value: Awaited<ReturnType<Ketcher['structService']['calculate']>>): BasicChemicalProperties | null {
  const mass = (item: unknown): item is string | number => (typeof item === 'number' || typeof item === 'string' && item.trim() !== '')
    && Number.isFinite(Number(item)) && Number(item) >= 0
  if (!value || typeof value.gross !== 'string' || !value.gross.trim()
    || typeof value['mass-composition'] !== 'string' || !value['mass-composition'].trim()
    || !mass(value['molecular-weight']) || !mass(value['monoisotopic-mass'])) return null
  return { gross: value.gross, 'molecular-weight': value['molecular-weight'],
    'monoisotopic-mass': value['monoisotopic-mass'], 'mass-composition': value['mass-composition'] }
}

export function createChemicalPropertiesRequest(options: ChemicalPropertiesRequestOptions) {
  let sequence = 0
  let disposed = false
  let active: { id: number; context: ChemicalPropertiesContext | null; selection: string } | null = null
  let detach = () => {}

  function invalidate(reason: 'cancelled' | 'source-changed' | 'closed') {
    if (disposed) return
    if (reason === 'closed') disposed = true
    sequence += 1
    active = null
    detach()
    detach = () => {}
    options.onState({ status: 'idle', reason })
  }
  const unsubscribe = options.subscribeInvalidation(() => {
    if (active) invalidate('source-changed')
  })

  function isCurrent(id: number): boolean {
    if (disposed || !active || active.id !== id || sequence !== id) return false
    const captured = active.context
    const current = options.readCurrent()
    const matches = !captured ? current === null : current !== null
      && current.tabId === captured.tabId && current.documentId === captured.documentId
      && current.revision === captured.revision && current.session === captured.session
      && current.ketcher === captured.ketcher && current.signal === captured.signal && !captured.signal.aborted
      && JSON.stringify(current.ketcher.editor.selection() ?? {}) === active.selection
    if (!matches) invalidate('source-changed')
    return matches
  }

  function commit(id: number, state: ChemicalPropertiesState): ChemicalPropertiesCompletion {
    if (!isCurrent(id)) return { status: 'discarded', requestId: id }
    options.onState(state)
    return { status: 'committed', requestId: id }
  }

  async function request(): Promise<ChemicalPropertiesCompletion> {
    const id = ++sequence
    if (disposed) return { status: 'discarded', requestId: id }
    detach()
    detach = () => {}
    const current = options.readCurrent()
    const context = current ? { ...current } : null
    active = { id, context, selection: '{}' }
    if (!context) return commit(id, { status: 'unavailable', requestId: id, reason: 'editor-unavailable' })
    // selectionRevision is a request-local generation, not an application selection revision counter.
    const target = getIsotopeTarget(context.ketcher.editor, {
      tabId: context.tabId, documentId: context.documentId, revision: context.revision, selectionRevision: id,
    }, 'selected-molecule')
    active.selection = JSON.stringify(target.selection)
    const source: Source = { origin: target.origin, selection: target.selection, componentCount: target.componentCount }
    const changed = (payload?: unknown) => {
      if (active?.id === id) invalidate('source-changed')
      return payload
    }
    const editor = context.ketcher.editor
    const structureSubscription = editor.subscribe('change', changed)
    const selectionSubscription = editor.subscribe('selectionChange', changed)
    context.signal.addEventListener('abort', changed)
    detach = () => {
      editor.unsubscribe('change', structureSubscription)
      editor.unsubscribe('selectionChange', selectionSubscription)
      context.signal.removeEventListener('abort', changed)
    }
    if (target.status !== 'ready') return commit(id, { status: 'unavailable', requestId: id, reason: targetReason(target), source })
    if (!isCurrent(id)) return { status: 'discarded', requestId: id }
    options.onState({ status: 'loading', requestId: id, target })
    if (!isCurrent(id)) return { status: 'discarded', requestId: id }

    let state: ChemicalPropertiesState
    try {
      const service = context.ketcher.structService
      const properties = basicProperties(await service.calculate({ struct: target.ket,
        properties: ['gross', 'molecular-weight', 'monoisotopic-mass', 'mass-composition'] }))
      if (!isCurrent(id)) return { status: 'discarded', requestId: id }
      if (!properties) {
        state = { status: 'unavailable', requestId: id, reason: 'properties-unavailable', source }
      } else {
        const composition = await getIsotopeComposition(target.ket, service)
        if (!isCurrent(id)) return { status: 'discarded', requestId: id }
        if (composition.kind === 'unknown') {
          state = { status: 'unavailable', requestId: id, reason: 'composition-unavailable', compositionReason: composition.reason, source }
        } else {
          const distribution = calculateIsotopeDistribution(composition)
          state = { status: 'ready', requestId: id, target, properties, composition,
            distribution: distribution.status === 'ok' ? distribution : { status: 'unavailable', reason: distribution.status } }
        }
      }
    } catch {
      state = { status: 'unavailable', requestId: id, reason: 'properties-unavailable', source }
    }
    // Publication is synchronous with the final identity check; callers never receive an unchecked result to render.
    return commit(id, state)
  }

  return {
    request,
    cancel: () => invalidate('cancelled'),
    invalidate: () => invalidate('source-changed'),
    dispose() {
      if (disposed) return
      invalidate('closed')
      unsubscribe()
    },
  }
}
