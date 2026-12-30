import type { Ketcher } from 'ketcher-core'
import type { EditorSession } from './EditorSession'
import { getIsotopeTarget, type IsotopeTargetOrigin } from './isotopeTarget'
import {
  createChemicalPropertiesRequest,
  type ChemicalPropertiesContext,
  type ChemicalPropertiesState,
} from './chemicalPropertiesRequest'

type Session = EditorSession<{ ketcher: Ketcher }>
type Subscribe = (listener: () => void) => () => void

export function connectSessionProperties(
  read: () => { tabId: string; documentId: string; revision: number; session: Session } | null,
  subscribe: Subscribe, onState: (state: ChemicalPropertiesState) => void,
) {
  const readCurrent = (): ChemicalPropertiesContext | null => {
    const source = read()
    if (!source) return null
    const { session } = source
    return { ...source, signal: session.abort.signal, ketcher: session.adapter.ketcher }
  }
  return createChemicalPropertiesRequest({
    readCurrent,
    subscribeInvalidation(listener) {
      let previous = readCurrent()
      return subscribe(() => {
        const next = readCurrent()
        const changed = previous?.tabId !== next?.tabId || previous?.documentId !== next?.documentId
          || previous?.revision !== next?.revision || previous?.session !== next?.session
          || previous?.signal !== next?.signal || previous?.ketcher !== next?.ketcher
        previous = next
        if (changed) listener()
      })
    },
    onState,
  })
}

export async function calculateFormula(session: Session | undefined, ket: string) {
  const service = session?.adapter.ketcher.structService
  if (!service) throw new Error('No calculator')
  const { gross } = await service.calculate({ struct: ket, properties: ['gross'] })
  if (typeof gross !== 'string') throw new Error('Missing formula')
  return gross
}

export function watchSelectedMolecule(session: Session, origin: IsotopeTargetOrigin,
  permission: AbortSignal, validDocument: () => boolean, subscribe: Subscribe) {
  const { ketcher } = session.adapter
  const { editor } = ketcher
  const valid = () => validDocument() && session.adapter.ketcher === ketcher
  if (!valid()) return null
  const target = getIsotopeTarget(editor, origin, 'selected-molecule')
  if (target.status !== 'ready' || target.scope !== 'selection') return null
  const selected = JSON.stringify(target.selection)
  const lifetime = new AbortController()
  const current = () => !lifetime.signal.aborted && valid() && JSON.stringify(editor.selection() ?? {}) === selected
  // 重选原分子也不能复活旧授权。先撤交付，计算任务由登记表在实际停止后释放。
  const invalidate = (payload?: unknown) => {
    lifetime.abort()
    return payload
  }
  const change = editor.subscribe('change', invalidate)
  const selection = editor.subscribe('selectionChange', invalidate)
  session.abort.signal.addEventListener('abort', invalidate)
  permission.addEventListener('abort', invalidate)
  const unsubscribe = subscribe(() => { if (!valid()) invalidate() })
  const detach = () => {
    unsubscribe()
    permission.removeEventListener('abort', invalidate)
    session.abort.signal.removeEventListener('abort', invalidate)
    editor.unsubscribe('change', change)
    editor.unsubscribe('selectionChange', selection)
  }
  if (lifetime.signal.aborted) detach()
  else lifetime.signal.addEventListener('abort', detach, { once: true })
  return Object.freeze({
    ket: target.ket, signal: lifetime.signal, current, release: () => lifetime.abort(),
  })
}
