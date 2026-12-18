import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EditorSessionRegistry } from '../../packages/core/src/ketcher/EditorSession'
import type {
  ChemicalPropertiesContext,
  ChemicalPropertiesState,
  createChemicalPropertiesRequest,
} from '../../packages/core/src/ketcher/chemicalPropertiesRequest'
import type { documentStore, DocumentListener, DocumentState } from '../../packages/core/src/services/document/documentStore'
import { connectPropertiesWindow } from '../../packages/core/src/services/document/chemicalProperties'

type Store = Pick<typeof documentStore, 'activeTabId' | 'draftId' | 'documentId' | 'revision'
  | 'boundEditorTabId' | 'editorSessions' | 'busy' | 'dirty' | 'documentName' | 'filePath' | 'gridEnabled'>
type Session = NonNullable<ReturnType<Store['editorSessions']['get']>>
type Controller = ReturnType<typeof createChemicalPropertiesRequest>

const mocks = vi.hoisted(() => ({
  store: {} as Store,
  subscribers: new Set<DocumentListener>(),
  subscribe: vi.fn<(listener: DocumentListener) => () => void>(),
  unsubscribe: vi.fn(),
  createRequest: vi.fn<typeof createChemicalPropertiesRequest>(),
}))

vi.mock('../../packages/core/src/services/document/documentStore', () => ({ documentStore: mocks.store }))
vi.mock('../../packages/core/src/services/document/documentService', () => ({ documentService: { subscribe: mocks.subscribe } }))
vi.mock('../../packages/core/src/ketcher/chemicalPropertiesRequest', () => ({ createChemicalPropertiesRequest: mocks.createRequest }))
// The real-controller disposal check needs no calculation modules or Ketcher runtime.
vi.mock('../../packages/core/src/ketcher/isotopeTarget', () => ({ getIsotopeTarget: vi.fn() }))
vi.mock('../../packages/core/src/ketcher/isotopeComposition', () => ({ getIsotopeComposition: vi.fn() }))
vi.mock('../../packages/core/src/services/check/isotopeDistribution', () => ({ calculateIsotopeDistribution: vi.fn() }))

function ketcher(): Session['adapter']['ketcher'] {
  // Identity-only editor double: this suite does not execute chemistry or touch the UI.
  return { editor: {}, structService: {} } as Session['adapter']['ketcher']
}

function makeAvailable() {
  const initial: Store = {
    activeTabId: 'tab-A', draftId: 'draft-A', documentId: null, revision: 17,
    boundEditorTabId: 'tab-A', editorSessions: new EditorSessionRegistry<Session['adapter']>(),
    busy: false, dirty: false, documentName: 'Untitled', filePath: null, gridEnabled: false,
  }
  Object.assign(mocks.store, initial)
  mocks.store.editorSessions.mount('tab-A', { ketcher: ketcher(), container: {} as HTMLElement })
  const session = mocks.store.editorSessions.activate('tab-A')
  session.revision = 3
  return session
}

function currentState(): DocumentState {
  const store = mocks.store
  return {
    activeTabId: store.activeTabId, busy: store.busy, dirty: store.dirty,
    documentName: store.documentName, filePath: store.filePath, grid: store.gridEnabled, brackets: [],
    tabs: [{ id: store.activeTabId, name: store.documentName, dirty: store.dirty }],
  }
}

function notify() {
  mocks.subscribers.forEach((listener) => listener(currentState()))
}

function connect() {
  const onState = vi.fn<(state: ChemicalPropertiesState) => void>()
  const controller = connectPropertiesWindow(onState)
  const options = mocks.createRequest.mock.calls.at(-1)![0]
  return { controller, options, onState }
}

function subscribe() {
  const connection = connect()
  const listener = vi.fn()
  const unsubscribe = connection.options.subscribeInvalidation(listener)
  return { ...connection, listener, unsubscribe }
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.subscribers.clear()
  makeAvailable()
  mocks.subscribe.mockImplementation((listener) => {
    mocks.subscribers.add(listener)
    listener(currentState()) // Match the production service's synchronous initial notification.
    return () => {
      mocks.subscribers.delete(listener)
      mocks.unsubscribe(listener)
    }
  })
  mocks.createRequest.mockImplementation((): Controller => ({
    request: vi.fn<Controller['request']>(), cancel: vi.fn(), invalidate: vi.fn(), dispose: vi.fn(),
  }))
})

afterEach(() => {
  mocks.subscribers.clear()
  vi.restoreAllMocks()
})

const invalidContexts: Array<[string, () => void]> = [
  ['busy', () => { mocks.store.busy = true }],
  ['unbound', () => { mocks.store.boundEditorTabId = null }],
  ['bound to another tab', () => { mocks.store.boundEditorTabId = 'tab-B' }],
  ['missing session', () => { vi.spyOn(mocks.store.editorSessions, 'get').mockReturnValue(undefined) }],
  ['mounted session', () => { mocks.store.editorSessions.get('tab-A')!.status = 'mounted' }],
  ['suspended session', () => { mocks.store.editorSessions.suspend('tab-A') }],
  ['disposed session', () => { mocks.store.editorSessions.get('tab-A')!.status = 'disposed' }],
  ['aborted session', () => { mocks.store.editorSessions.get('tab-A')!.abort.abort() }],
]

describe('document chemical properties connector: current context', () => {
  it('passes the state callback through and returns the request controller without starting a request', () => {
    const { controller, options, onState } = connect()
    expect(mocks.createRequest).toHaveBeenCalledOnce()
    expect(controller).toBe(mocks.createRequest.mock.results[0].value)
    expect(options.onState).toBe(onState)
    expect(controller.request).not.toHaveBeenCalled()
    const state: ChemicalPropertiesState = { status: 'idle', reason: 'cancelled' }
    options.onState(state)
    expect(onState).toHaveBeenCalledExactlyOnceWith(state)
  })

  it('reads the live draft identity, document revision and actual registered session, signal and Ketcher', () => {
    const session = mocks.store.editorSessions.get('tab-A')!
    const { options } = connect()
    const current = options.readCurrent()!
    expect(current).toEqual({
      tabId: 'tab-A', documentId: 'draft-A', revision: 17,
      session, signal: session.abort.signal, ketcher: session.adapter.ketcher,
    })
    expect(current.session).toBe(session)
    expect(current.signal).toBe(session.abort.signal)
    expect(current.ketcher).toBe(session.adapter.ketcher)
    expect(current.revision).not.toBe(session.revision)
    expect(mocks.store.documentId).toBeNull()
    mocks.store.documentId = 'saved-file-id'
    expect(options.readCurrent()?.documentId).toBe('draft-A')
    mocks.store.draftId = 'replacement-draft'
    mocks.store.revision++
    expect(options.readCurrent()).toMatchObject({ documentId: 'replacement-draft', revision: 18 })
    expect(current).toMatchObject({ documentId: 'draft-A', revision: 17 })
  })

  it.each(invalidContexts)('returns null initially for %s without a spurious initial invalidation', (_name, invalidate) => {
    invalidate()
    const { options, listener } = subscribe()
    expect(options.readCurrent()).toBeNull()
    notify()
    expect(listener).not.toHaveBeenCalled()
  })
})

describe('document chemical properties connector: source invalidation', () => {
  const identityChanges: Array<[keyof ChemicalPropertiesContext, (session: Session) => void]> = [
    ['tabId', (session) => {
      // Hold other identities fixed to prove the tab comparison independently.
      vi.spyOn(mocks.store.editorSessions, 'get').mockReturnValue(session)
      mocks.store.activeTabId = 'tab-B'
      mocks.store.boundEditorTabId = 'tab-B'
    }],
    ['documentId', () => { mocks.store.draftId = 'new-draft' }],
    ['revision', () => { mocks.store.revision++ }],
    ['session', (session) => {
      vi.spyOn(mocks.store.editorSessions, 'get').mockReturnValue({ ...session })
    }],
    ['signal', (session) => {
      vi.spyOn(session.abort, 'signal', 'get').mockReturnValue(new AbortController().signal)
    }],
    ['ketcher', (session) => { session.adapter.ketcher = ketcher() }],
  ]

  it.each(identityChanges)('invalidates for a change to %s alone and ignores repeated notifications', (field, change) => {
    const session = mocks.store.editorSessions.get('tab-A')!
    const { options, listener } = subscribe()
    const before = options.readCurrent()!
    expect(listener).not.toHaveBeenCalled()
    change(session)
    const after = options.readCurrent()!
    expect(after).not.toBeNull()
    expect(after[field]).not.toBe(before[field])
    expect(after).toEqual({ ...before, [field]: after[field] })
    notify()
    expect(listener).toHaveBeenCalledTimes(1)
    notify()
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it.each(invalidContexts)('invalidates when a valid context becomes %s', (_name, invalidate) => {
    const { options, listener } = subscribe()
    expect(options.readCurrent()).not.toBeNull()
    invalidate()
    notify()
    expect(options.readCurrent()).toBeNull()
    expect(listener).toHaveBeenCalledTimes(1)
    notify()
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it.each(invalidContexts)('invalidates when an initially %s context becomes valid', (_name, invalidate) => {
    invalidate()
    const { options, listener } = subscribe()
    expect(options.readCurrent()).toBeNull()
    makeAvailable()
    notify()
    expect(options.readCurrent()).not.toBeNull()
    expect(listener).toHaveBeenCalledTimes(1)
    notify()
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('notifies both busy transitions even when the final context is identical', () => {
    const { options, listener } = subscribe()
    const initial = options.readCurrent()
    mocks.store.busy = true
    notify()
    expect(listener).toHaveBeenCalledTimes(1)
    expect(options.readCurrent()).toBeNull()
    mocks.store.busy = false
    notify()
    expect(listener).toHaveBeenCalledTimes(2)
    expect(options.readCurrent()).toEqual(initial)
  })

  it('preserves each synchronous A → B → A notification with the original session on return', () => {
    const { options, listener } = subscribe()
    const initial = options.readCurrent()
    mocks.store.editorSessions.mount('tab-B', { ketcher: ketcher(), container: {} as HTMLElement })
    mocks.store.editorSessions.suspend('tab-A')
    mocks.store.editorSessions.activate('tab-B')
    Object.assign(mocks.store, { activeTabId: 'tab-B', boundEditorTabId: 'tab-B', draftId: 'draft-B', revision: 5 })
    notify()
    expect(listener).toHaveBeenCalledTimes(1)
    mocks.store.editorSessions.suspend('tab-B')
    mocks.store.editorSessions.activate('tab-A')
    Object.assign(mocks.store, { activeTabId: 'tab-A', boundEditorTabId: 'tab-A', draftId: 'draft-A', revision: 17 })
    notify()
    expect(listener).toHaveBeenCalledTimes(2)
    expect(options.readCurrent()).toEqual(initial)
    notify()
    expect(listener).toHaveBeenCalledTimes(2)
  })

  it('ignores unrelated document notifications and changes between two unavailable contexts', () => {
    const { listener } = subscribe()
    const unrelatedChanges = [
      () => { mocks.store.documentId = 'saved-file-id' },
      () => { mocks.store.documentName = 'Renamed' },
      () => { mocks.store.filePath = 'C:/example.mold' },
      () => { mocks.store.dirty = true },
      () => { mocks.store.gridEnabled = true },
      () => { mocks.store.editorSessions.mount('tab-B', { ketcher: ketcher(), container: {} as HTMLElement }) },
    ]
    for (const change of unrelatedChanges) {
      change()
      notify()
      expect(listener).not.toHaveBeenCalled()
    }
    mocks.store.busy = true
    notify()
    expect(listener).toHaveBeenCalledTimes(1)
    mocks.store.boundEditorTabId = null
    notify()
    mocks.store.busy = false
    notify()
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('updates the previous snapshot before invoking a reentrant invalidation listener', () => {
    const { listener } = subscribe()
    listener.mockImplementationOnce(notify)
    mocks.store.revision++
    notify()
    expect(listener).toHaveBeenCalledTimes(1)
  })
})

describe('document chemical properties connector: subscription lifetime', () => {
  it('returns the document unsubscribe function and stops notifications after it is called', () => {
    const { unsubscribe, listener } = subscribe()
    expect(mocks.subscribe).toHaveBeenCalledOnce()
    expect(mocks.subscribers.size).toBe(1)
    expect(unsubscribe).toBe(mocks.subscribe.mock.results[0].value)
    unsubscribe()
    expect(mocks.unsubscribe).toHaveBeenCalledExactlyOnceWith(mocks.subscribe.mock.calls[0][0])
    expect(mocks.subscribers.size).toBe(0)
    mocks.store.revision++
    notify()
    expect(listener).not.toHaveBeenCalled()
  })

  it('the real request controller disposes its document subscriber once without removing other subscribers', async () => {
    const actual = await vi.importActual<typeof import('../../packages/core/src/ketcher/chemicalPropertiesRequest')>(
      '../../packages/core/src/ketcher/chemicalPropertiesRequest',
    )
    mocks.createRequest.mockImplementationOnce(actual.createChemicalPropertiesRequest)
    const otherListener = vi.fn<DocumentListener>()
    const unsubscribeOther = mocks.subscribe(otherListener)
    const { controller, onState } = connect()
    expect(mocks.subscribers.size).toBe(2)
    controller.dispose()
    controller.dispose()
    expect(mocks.unsubscribe).toHaveBeenCalledExactlyOnceWith(mocks.subscribe.mock.calls[1][0])
    expect(mocks.subscribers.size).toBe(1)
    expect(mocks.subscribers.has(otherListener)).toBe(true)
    expect(onState).toHaveBeenCalledExactlyOnceWith({ status: 'idle', reason: 'closed' })
    mocks.store.revision++
    notify()
    expect(otherListener).toHaveBeenCalledTimes(2)
    expect(onState).toHaveBeenCalledTimes(1)
    unsubscribeOther()
    expect(mocks.subscribers.size).toBe(0)
  })
})
