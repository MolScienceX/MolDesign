import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fixture } from '../../packages/core/src/ketcher/testFixtures'
type Struct = ReturnType<typeof fixture.empty>
import {
  createChemicalPropertiesRequest,
  type BasicChemicalProperties,
  type ChemicalPropertiesContext,
  type ChemicalPropertiesReason,
  type ChemicalPropertiesState,
} from '../../packages/core/src/ketcher/chemicalPropertiesRequest'
import type { IsotopeCompositionService } from '../../packages/core/src/ketcher/isotopeComposition'

type Selection = Record<string, number[]>
type Molecule = {
  type: string
  atoms: Array<{ label: string; location: number[]; charge?: number; implicitHCount?: number }>
  bonds: Array<{ type: number; atoms: number[] }>
}
type CalculateResult = Awaited<ReturnType<IsotopeCompositionService['calculate']>>
type EventName = 'change' | 'selectionChange'
type Listener = (payload?: unknown) => unknown
type Stage = 'properties' | 'check' | 'formula' | 'hydrogens'
const serializer = fixture
const benzene = (JSON.parse(readFileSync(new URL('../fixtures/isotope-editor-benzene.json', import.meta.url), 'utf8')) as { mol0: Molecule }).mol0
const ring = (): Selection => ({ atoms: [0, 1, 2, 3, 4, 5], bonds: [0, 1, 2, 3, 4, 5] })
const ethanol = (): Selection => ({ atoms: [6, 7, 8], bonds: [6, 7] })
const secret = 'PRIVATE engine detail /home/worker/internal/input.ket'
const disposers: Array<() => void> = []
afterEach(() => {
  disposers.splice(0).forEach((dispose) => dispose())
  vi.restoreAllMocks()
})

function chain(labels: string[], x = 25): Molecule {
  return {
    type: 'molecule',
    atoms: labels.map((label, i) => ({ label, location: [x + i, 0, 0] })),
    bonds: labels.slice(1).map((_, i) => ({ type: 1, atoms: [i, i + 1] })),
  }
}
function structure(...molecules: Molecule[]): Struct {
  return serializer.deserialize(JSON.stringify({
    root: { nodes: molecules.map((_, i) => ({ $ref: `mol${i}` })) },
    ...Object.fromEntries(molecules.map((molecule, i) => [`mol${i}`, molecule])),
  }))
}
function twoMolecules() { return structure(benzene, chain(['C', 'C', 'O'])) }
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

const benzeneProperties: BasicChemicalProperties = {
  gross: 'C6 H6', 'molecular-weight': '78.1118', 'monoisotopic-mass': 78.04695019338,
  'mass-composition': 'C 92.26% H 7.74%',
}
const ethanolProperties: BasicChemicalProperties = {
  gross: 'C2 H6 O', 'molecular-weight': 46.0684, 'monoisotopic-mass': '46.04186481295',
  'mass-composition': 'C 52.14% H 13.13% O 34.73%',
}
function response(properties: BasicChemicalProperties): CalculateResult {
  // The extra engine field must not become a fifth displayed property.
  return { ...properties, 'most-abundant-mass': 999 }
}
function sampleProperties(ket: string) {
  const graph = serializer.deserialize(ket)
  const labels = [...graph.atoms.values()].map((atom) => atom.label)
  if (labels.length === 6 && labels.every((label) => label === 'C') && graph.bonds.size === 6) {
    return { properties: benzeneProperties, hydrogens: [0, 1, 2, 3, 4, 5] }
  }
  if (labels.join(',') === 'C,C,O' && graph.bonds.size === 2) {
    return { properties: ethanolProperties, hydrogens: [0, 0, 0, 1, 1, 2] }
  }
  throw new Error(`No canned engine response for ${labels.join(',')}`)
}
function explicitHydrogens(ket: string, attachments: number[]) {
  const document = JSON.parse(ket) as { root: { nodes: Array<{ $ref: string }> }; [key: string]: unknown }
  const molecule = document[document.root.nodes[0].$ref] as Molecule
  // Ketcher omits the bonds property for an isolated atom (for example NH4+).
  molecule.bonds ??= []
  for (const atom of molecule.atoms) delete atom.implicitHCount
  for (const parent of attachments) {
    const id = molecule.atoms.push({ label: 'H', location: [parent, 1, 0] }) - 1
    molecule.bonds.push({ type: 1, atoms: [parent, id] })
  }
  return { struct: JSON.stringify(document), format: fixture.ketFormat }
}

// Only editor getters/events and the public engine boundary are doubled; all three calculation modules are real.
function harness(struct = structure(benzene), selection: Selection | null = null, initialNotification = false) {
  const model = { struct, selection }
  const listeners = { change: new Set<Listener>(), selectionChange: new Set<Listener>() }
  const editor = {
    struct: vi.fn(() => model.struct),
    selection: vi.fn(() => model.selection),
    subscribe: vi.fn((event: EventName, callback: Listener) => { listeners[event].add(callback); return callback }),
    unsubscribe: vi.fn((event: EventName, callback: Listener) => { listeners[event].delete(callback) }),
  }
  const service = {
    calculate: vi.fn<IsotopeCompositionService['calculate']>(async ({ struct }) => response(sampleProperties(struct).properties)),
    check: vi.fn<IsotopeCompositionService['check']>(async () => ({})),
    toggleExplicitHydrogens: vi.fn<IsotopeCompositionService['toggleExplicitHydrogens']>(async ({ struct }) => explicitHydrogens(struct, sampleProperties(struct).hydrogens)),
  }
  const abort = new AbortController()
  const context: ChemicalPropertiesContext = {
    tabId: 'tab-A', documentId: 'draft-A', revision: 17, session: {}, signal: abort.signal,
    ketcher: { editor, structService: service } as unknown as ChemicalPropertiesContext['ketcher'],
  }
  const environment = { current: context as ChemicalPropertiesContext | null }
  const invalidations = new Set<() => void>()
  const unsubscribe = vi.fn()
  const readCurrent = vi.fn(() => environment.current)
  const subscribeInvalidation = vi.fn((listener: () => void) => {
    invalidations.add(listener)
    if (initialNotification) listener()
    return () => { invalidations.delete(listener); unsubscribe() }
  })
  function openWindow() {
    const states: ChemicalPropertiesState[] = []
    const onState = vi.fn((state: ChemicalPropertiesState) => { states.push(state) })
    const controller = createChemicalPropertiesRequest({ readCurrent, subscribeInvalidation, onState })
    disposers.push(controller.dispose)
    return { controller, states, onState }
  }
  return {
    model, editor, service, abort, context, environment, invalidations, unsubscribe, readCurrent, subscribeInvalidation,
    listeners, openWindow, ...openWindow(),
    emit(event: EventName, payload?: unknown) { return [...listeners[event]].map((listener) => listener(payload)) },
    notify() { [...invalidations].forEach((listener) => listener()) },
  }
}
type Harness = ReturnType<typeof harness>
function last(window: { states: ChemicalPropertiesState[] }) { return window.states.at(-1)! }
function loading(window: { states: ChemicalPropertiesState[] }) {
  const state = last(window)
  expect(state.status).toBe('loading')
  if (state.status !== 'loading') throw new Error('Expected loading state')
  return state
}
function ready(window: { states: ChemicalPropertiesState[] }) {
  const state = last(window)
  expect(state.status, JSON.stringify(state)).toBe('ready')
  if (state.status !== 'ready') throw new Error('Expected ready state')
  return state
}
function noResult(state: ChemicalPropertiesState) {
  expect(state).not.toHaveProperty('properties')
  expect(state).not.toHaveProperty('distribution')
  expect(state).not.toHaveProperty('composition')
}
function noService(h: Harness) {
  expect(h.service.calculate).not.toHaveBeenCalled()
  expect(h.service.check).not.toHaveBeenCalled()
  expect(h.service.toggleExplicitHydrogens).not.toHaveBeenCalled()
}
function noDetails(states: ChemicalPropertiesState[]) {
  const json = JSON.stringify(states)
  expect(json).not.toContain(secret)
  expect(json).not.toMatch(/"(?:detail|error|message|stack)":/)
}
function terminals(window: { states: ChemicalPropertiesState[] }) {
  return window.states.filter((state) => state.status === 'ready' || state.status === 'unavailable')
}

// Gates announce exact service boundaries so races never depend on sleeps or scheduler timing.
function gate(h: Harness, stage: Stage) {
  const entered = deferred<void>()
  const pending = deferred<unknown>()
  let input = ''
  let used = false
  const wait = (struct: string) => { input = struct; used = true; entered.resolve(); return pending.promise }
  if (stage === 'properties' || stage === 'formula') {
    const previous = h.service.calculate.getMockImplementation()!
    h.service.calculate.mockImplementation((data, options) => {
      const matches = stage === 'properties' ? data.properties.length === 4 : data.properties.length === 1
      return !used && matches ? wait(data.struct) as Promise<CalculateResult> : previous(data, options)
    })
  } else if (stage === 'check') {
    const previous = h.service.check.getMockImplementation()!
    h.service.check.mockImplementation((data, options) => !used
      ? wait(data.struct) as ReturnType<IsotopeCompositionService['check']> : previous(data, options))
  } else {
    const previous = h.service.toggleExplicitHydrogens.getMockImplementation()!
    h.service.toggleExplicitHydrogens.mockImplementation((data, options) => !used
      ? wait(data.struct) as ReturnType<IsotopeCompositionService['toggleExplicitHydrogens']> : previous(data, options))
  }
  return {
    entered: entered.promise,
    succeed() {
      expect(used).toBe(true)
      pending.resolve(stage === 'check' ? {} : stage === 'hydrogens'
        ? explicitHydrogens(input, sampleProperties(input).hydrogens) : response(sampleProperties(input).properties))
    },
    fail() { expect(used).toBe(true); pending.reject(new Error(secret)) },
  }
}

describe('chemical properties: one synchronous target snapshot and real calculation chain', () => {
  it('captures origin/raw selection synchronously, then uses only the selected KET for all four properties and distribution', async () => {
    const selection = { atoms: [8, 6, 7, 6], bonds: [7, 6, 7], texts: [] as number[] }
    const h = harness(twoMolecules(), selection)
    const delayed = gate(h, 'properties')
    const pending = h.controller.request()
    const initial = loading(h)
    const snapshot = structuredClone(initial.target)
    expect(h.editor.struct).toHaveBeenCalledExactlyOnceWith()
    expect(h.editor.selection.mock.calls.every((args) => args.length === 0)).toBe(true)
    expect(initial.target).toMatchObject({
      status: 'ready', scope: 'selection', componentCount: 2, selection,
      origin: { tabId: 'tab-A', documentId: 'draft-A', revision: 17, selectionRevision: initial.requestId },
    })
    expect(initial.target.selection).not.toBe(selection)
    expect(initial.target.selection.atoms).not.toBe(selection.atoms)
    expect(initial.target.origin).not.toBe(h.context)
    const selected = serializer.deserialize(initial.target.ket)
    expect([...selected.atoms.values()].map((atom) => atom.label)).toEqual(['C', 'C', 'O'])
    expect(selected.bonds.size).toBe(2)
    expect(serializer.deserialize(initial.target.sourceKet).atoms.size).toBe(9)
    expect(initial.target.ket).not.toBe(initial.target.sourceKet)
    const originalStruct = h.model.struct
    h.model.struct = serializer.deserialize(serializer.serialize(originalStruct))
    h.model.selection = structuredClone(selection)
    selection.atoms.splice(0, selection.atoms.length, 0)
    selection.bonds.push(0)
    originalStruct.atoms.get(8)!.label = 'N'
    expect(initial.target).toEqual(snapshot)
    delayed.succeed()
    expect(await pending).toEqual({ status: 'committed', requestId: initial.requestId })
    const result = ready(h)
    expect(h.states.map((state) => state.status)).toEqual(['loading', 'ready'])
    expect(result.target).toBe(initial.target)
    expect(result.properties).toEqual(ethanolProperties)
    expect(Object.keys(result.properties).sort()).toEqual(['gross', 'mass-composition', 'molecular-weight', 'monoisotopic-mass'])
    expect(h.service.calculate.mock.calls).toEqual([
      [{ struct: snapshot.ket, properties: ['gross', 'molecular-weight', 'monoisotopic-mass', 'mass-composition'] }],
      [{ struct: snapshot.ket, properties: ['gross'] }, { 'gross-formula-add-isotopes': false }],
    ])
    expect(h.service.check).toHaveBeenCalledExactlyOnceWith({ struct: snapshot.ket, types: ['query', 'pseudoatoms', 'rgroups', 'valence', 'radicals'] })
    expect(h.service.toggleExplicitHydrogens).toHaveBeenCalledExactlyOnceWith({ struct: snapshot.ket, output_format: fixture.ketFormat, mode: 'auto' })
    expect(result.composition).toEqual({ kind: 'known', charge: 0, elements: { C: 2, O: 1, H: 6 }, fixedIsotopes: [], hydrogens: { implicit: 6, explicit: 0, fixed: 0 } })
    expect(result.distribution.status).toBe('ok')
    if (result.distribution.status !== 'ok') throw new Error('Expected real distribution')
    expect(result.distribution.peaks[0].mass).toBeCloseTo(46.04186481295, 9)
    expect(result.distribution.peaks[0].relativeIntensity).toBe(100)
    expect(result.distribution.peaks.length).toBeGreaterThan(1)
    expect(result.distribution.retainedProbability + result.distribution.omittedProbability).toBeCloseTo(1, 12)
  })

  it('publishes a normal whole-document benzene result and treats selectionRevision as request generation only', async () => {
    const h = harness()
    expect(h.context).not.toHaveProperty('selectionRevision')
    const first = await h.controller.request()
    const result = ready(h)
    expect(result.target.ket).toBe(result.target.sourceKet)
    expect(result.target.scope).toBe('document')
    expect(result.properties).toEqual(benzeneProperties)
    expect(result.composition.elements).toEqual({ C: 6, H: 6 })
    expect(result.distribution.status).toBe('ok')
    if (result.distribution.status !== 'ok') throw new Error('Expected benzene distribution')
    expect(result.distribution.peaks[0].mass).toBeCloseTo(78.04695019338, 9)
    expect(result.distribution.peaks[0].relativeIntensity).toBe(100)
    h.controller.cancel()
    const next = await h.controller.request()
    expect(next.status).toBe('committed')
    expect(next.requestId).toBeGreaterThan(first.requestId)
    expect(ready(h).target.origin).toEqual({ tabId: 'tab-A', documentId: 'draft-A', revision: 17, selectionRevision: next.requestId })
  })

  it.each<[string, () => Struct, Selection | null, ChemicalPropertiesReason, number]>([
    ['single atom click', () => structure(benzene), { atoms: [0] }, 'single-molecule-partial-selection', 1],
    ['single bond click', () => structure(benzene), { bonds: [0] }, 'single-molecule-partial-selection', 1],
    ['single partial ring', () => structure(benzene), { atoms: [0, 2, 4], bonds: [0, 2] }, 'single-molecule-partial-selection', 1],
    ['single all atoms without bonds', () => structure(benzene), { atoms: ring().atoms }, 'single-molecule-partial-selection', 1],
    ['multi no selection', twoMolecules, null, 'molecule-selection-required', 2],
    ['multi empty selection', twoMolecules, { atoms: [], bonds: [] }, 'molecule-selection-required', 2],
    ['multi atom click', twoMolecules, { atoms: [0] }, 'molecule-selection-required', 2],
    ['multi bond click', twoMolecules, { bonds: [0] }, 'molecule-selection-required', 2],
    ['multi partial ring', twoMolecules, { atoms: ring().atoms, bonds: [0, 1] }, 'molecule-selection-required', 2],
    ['multi cross selection', twoMolecules, { atoms: [0, 6] }, 'multiple-molecules-selected', 2],
    ['full ring plus ethanol bond', twoMolecules, { ...ring(), bonds: [...ring().bonds, 6] }, 'multiple-molecules-selected', 2],
    ['both full molecules', twoMolecules, { atoms: [...ring().atoms, ...ethanol().atoms], bonds: [...ring().bonds, ...ethanol().bonds] }, 'multiple-molecules-selected', 2],
    ['empty canvas', () => fixture.empty(), null, 'empty-structure', 0],
    ['stale atom ID', twoMolecules, { atoms: [999] }, 'stale-selection', 2],
    ['non-molecular selection', twoMolecules, { ...ring(), texts: [0] }, 'unsupported-selection', 2],
  ])('%s replaces a previous result with its precise code and makes zero service calls', async (_name, makeStruct, selection, reason, componentCount) => {
    const h = harness()
    await h.controller.request()
    ready(h)
    h.model.struct = makeStruct()
    h.model.selection = selection
    for (const method of Object.values(h.service)) method.mockClear()
    const before = h.states.length
    const completion = await h.controller.request()
    expect(completion.status).toBe('committed')
    expect(h.states.slice(before)).toEqual([{
      status: 'unavailable', requestId: completion.requestId, reason,
      source: { origin: { tabId: 'tab-A', documentId: 'draft-A', revision: 17, selectionRevision: completion.requestId }, selection: selection ?? {}, componentCount },
    }])
    noResult(last(h))
    noService(h)
    noDetails(h.states)
  })

  it.each(['query', 'invalid-graph', 'getter-error'] as const)('maps target %s to a code without its detail or an engine call', async (kind) => {
    const h = harness()
    if (kind === 'query') h.model.struct.atoms.get(0)!.label = 'A'
    if (kind === 'invalid-graph') h.model.struct.bonds.add(fixture.bond({ begin: 0, end: 999, type: 1 }))
    if (kind === 'getter-error') h.editor.struct.mockImplementation(() => { throw new Error(secret) })
    const completion = await h.controller.request()
    expect(completion.status).toBe('committed')
    expect(last(h)).toMatchObject({ status: 'unavailable', reason: kind === 'query' ? 'unsupported-composition' : 'invalid-structure' })
    noResult(last(h))
    noService(h)
    noDetails(h.states)
  })

  it('clears a previous result when no editor is available', async () => {
    const h = harness()
    await h.controller.request()
    h.environment.current = null
    for (const method of Object.values(h.service)) method.mockClear()
    const completion = await h.controller.request()
    expect(last(h)).toEqual({ status: 'unavailable', reason: 'editor-unavailable', requestId: completion.requestId })
    expect(completion.status).toBe('committed')
    noService(h)
    expect(h.listeners.change.size + h.listeners.selectionChange.size).toBe(0)
  })
})

describe('chemical properties: reliable basic properties and translation-only failures', () => {
  it.each([
    ['non-neutral', ['N'], 'H4 N', [0, 0, 0, 0], 1],
    ['missing-isotope-data', ['Xe'], 'Xe', [], 0],
    ['limit-exceeded', [...Array<string>(100).fill('C'), ...Array<string>(20).fill('O')], 'C100 H202 O20', Array.from({ length: 202 }, (_, i) => i % 100), 0],
  ] as const)('retains all four reliable properties but no peaks for %s', async (reason, labels, gross, hydrogens, charge) => {
    const molecule = chain([...labels])
    molecule.atoms[0].charge = charge
    const h = harness(structure(molecule))
    const properties: BasicChemicalProperties = { gross, 'molecular-weight': '123.45', 'monoisotopic-mass': 123, 'mass-composition': 'verified engine result' }
    h.service.calculate.mockResolvedValue(response(properties))
    h.service.toggleExplicitHydrogens.mockImplementation(async ({ struct }) => explicitHydrogens(struct, [...hydrogens]))
    expect((await h.controller.request()).status).toBe('committed')
    const result = ready(h)
    expect(result.properties).toEqual(properties)
    expect(result.composition).toMatchObject({ kind: 'known', charge })
    expect(result.distribution).toEqual({ status: 'unavailable', reason })
    expect(result.distribution).not.toHaveProperty('peaks')
    noDetails(h.states)
  })

  it.each<unknown>([
    null, {}, { ...response(benzeneProperties), gross: '' }, { ...response(benzeneProperties), gross: 78 },
    { ...response(benzeneProperties), 'mass-composition': ' ' },
    ...[false, '', 'not-a-number', -1, Infinity, NaN, null].map((mass) => ({ ...response(benzeneProperties), 'molecular-weight': mass })),
    { ...response(benzeneProperties), 'monoisotopic-mass': -1 },
  ])('rejects malformed property response %# without retaining old properties', async (value) => {
    const h = harness()
    await h.controller.request()
    ready(h)
    h.service.check.mockClear()
    h.service.toggleExplicitHydrogens.mockClear()
    h.service.calculate.mockResolvedValueOnce(value as CalculateResult)
    const completion = await h.controller.request()
    expect(completion.status).toBe('committed')
    expect(last(h)).toMatchObject({ status: 'unavailable', reason: 'properties-unavailable' })
    noResult(last(h))
    expect(h.service.check).not.toHaveBeenCalled()
    expect(h.service.toggleExplicitHydrogens).not.toHaveBeenCalled()
    noDetails(h.states)
  })

  it.each<Stage>(['properties', 'check', 'formula', 'hydrogens'])('maps an engine rejection at %s to translation codes, never detail', async (stage) => {
    const h = harness()
    const delayed = gate(h, stage)
    const pending = h.controller.request()
    await delayed.entered
    delayed.fail()
    expect((await pending).status).toBe('committed')
    expect(last(h)).toMatchObject(stage === 'properties'
      ? { status: 'unavailable', reason: 'properties-unavailable' }
      : { status: 'unavailable', reason: 'composition-unavailable', compositionReason: 'engine-error' })
    noResult(last(h))
    noDetails(h.states)
    // A failed request must not poison retry on the same window/session.
    expect((await h.controller.request()).status).toBe('committed')
    ready(h)
  })

  it.each(['invalid-valence', 'malformed-check', 'formula-mismatch', 'malformed-ket', 'unresolved-hydrogens'] as const)('suppresses uncertain composition and detail for %s', async (kind) => {
    const h = harness()
    const reasons = { 'invalid-valence': 'invalid-valence', 'malformed-check': 'engine-error', 'formula-mismatch': 'composition-mismatch', 'malformed-ket': 'invalid-ket', 'unresolved-hydrogens': 'hydrogen-count-unresolved' }
    if (kind === 'invalid-valence') h.service.check.mockResolvedValue({ valence: secret })
    if (kind === 'malformed-check') h.service.check.mockResolvedValue({ valence: { detail: secret } } as unknown as Record<string, string>)
    if (kind === 'formula-mismatch') h.service.calculate.mockResolvedValueOnce(response(benzeneProperties)).mockResolvedValueOnce({ ...response(benzeneProperties), gross: 'C999 H6' })
    if (kind === 'malformed-ket') h.service.toggleExplicitHydrogens.mockResolvedValue({ struct: secret, format: fixture.ketFormat })
    if (kind === 'unresolved-hydrogens') h.service.toggleExplicitHydrogens.mockImplementation(async ({ struct }) => ({ struct, format: fixture.ketFormat }))
    const completion = await h.controller.request()
    expect(completion.status).toBe('committed')
    expect(last(h)).toMatchObject({ status: 'unavailable', reason: 'composition-unavailable', compositionReason: reasons[kind] })
    noResult(last(h))
    noDetails(h.states)
  })
})

describe('chemical properties: only the latest valid request may publish', () => {
  const races = (['properties', 'check', 'formula', 'hydrogens'] as const).flatMap((stage) =>
    (['success', 'failure'] as const).flatMap((outcome) => (['old-first', 'new-first'] as const).map((order) => ({ stage, outcome, order }))))
  it.each(races)('A benzene -> ethanol: old $stage $outcome, $order', async ({ stage, outcome, order }) => {
    const h = harness(twoMolecules(), ring())
    const oldGate = gate(h, stage)
    const old = h.controller.request()
    const oldId = loading(h).requestId
    await oldGate.entered
    h.model.selection = ethanol()
    h.emit('selectionChange', h.model.selection)
    const newGate = gate(h, 'properties')
    const latest = h.controller.request()
    const latestId = loading(h).requestId
    await newGate.entered
    expect(latestId).toBeGreaterThan(oldId)
    const settleOld = async () => {
      const publications = [...h.states]
      if (outcome === 'success') oldGate.succeed(); else oldGate.fail()
      expect(await old).toEqual({ status: 'discarded', requestId: oldId })
      expect(h.states).toEqual(publications)
    }
    if (order === 'old-first') await settleOld()
    newGate.succeed()
    expect(await latest).toEqual({ status: 'committed', requestId: latestId })
    const result = ready(h)
    expect(result.properties).toEqual(ethanolProperties)
    expect(result.target.atomIds).toEqual([6, 7, 8])
    expect(result.target.origin.selectionRevision).toBe(latestId)
    expect(result.composition.elements).toEqual({ C: 2, O: 1, H: 6 })
    if (order === 'new-first') await settleOld()
    expect(terminals(h)).toEqual([result])
    expect(last(h)).toBe(result)
    noDetails(h.states)
  })

  const transitions: Array<[string, (h: Harness) => void, 'source-changed' | 'cancelled' | 'closed']> = [
    ['A -> B -> A notification', (h) => { h.environment.current = { ...h.context, tabId: 'tab-B' }; h.notify(); h.environment.current = h.context; h.notify() }, 'source-changed'],
    ['close then reopen same ID with new session', (h) => { h.environment.current = null; h.notify(); h.environment.current = { ...h.context, session: {} }; h.notify() }, 'source-changed'],
    ['new draft in same tab', (h) => { h.environment.current = { ...h.context, documentId: 'draft-new' }; h.notify() }, 'source-changed'],
    ['revision changes then rolls back', (h) => { h.environment.current = { ...h.context, revision: 18 }; h.notify(); h.environment.current = h.context; h.notify() }, 'source-changed'],
    ['raw selection changes then rolls back', (h) => { h.model.selection = { atoms: [0] }; h.emit('selectionChange'); h.model.selection = null; h.emit('selectionChange') }, 'source-changed'],
    ['raw arrays mutate then roll back', (h) => { h.model.selection = ring(); const ids = h.model.selection.atoms; ids.pop(); h.emit('selectionChange'); ids.push(5); h.emit('selectionChange') }, 'source-changed'],
    ['structure change with identical identity', (h) => { h.emit('change') }, 'source-changed'],
    ['abort', (h) => { h.abort.abort(secret) }, 'source-changed'],
    ['explicit invalidation', (h) => { h.controller.invalidate() }, 'source-changed'],
    ['cancel', (h) => { h.controller.cancel() }, 'cancelled'],
    ['close window', (h) => { h.controller.dispose() }, 'closed'],
  ]
  it.each(transitions.flatMap(([name, change, reason]) => (['success', 'failure'] as const).map((outcome) => ({ name, change, reason, outcome }))))('$name permanently discards an outstanding $outcome', async ({ change, reason, outcome, name }) => {
    const h = harness(structure(benzene), name === 'raw arrays mutate then roll back' ? ring() : null)
    const delayed = gate(h, 'hydrogens')
    const pending = h.controller.request()
    const id = loading(h).requestId
    await delayed.entered
    change(h)
    expect(last(h)).toEqual({ status: 'idle', reason })
    expect(h.listeners.change.size + h.listeners.selectionChange.size).toBe(0)
    const publications = [...h.states]
    if (outcome === 'success') delayed.succeed(); else delayed.fail()
    expect(await pending).toEqual({ status: 'discarded', requestId: id })
    expect(h.states).toEqual(publications)
    expect(terminals(h)).toEqual([])
  })

  const silentChanges: Array<[string, (h: Harness) => void]> = [
    ['tab ID', (h) => { h.environment.current = { ...h.context, tabId: 'tab-B' } }],
    ['new draft', (h) => { h.environment.current = { ...h.context, documentId: 'draft-new' } }],
    ['new session with same IDs', (h) => { h.environment.current = { ...h.context, session: {} } }],
    ['revision mutated on caller object', (h) => { (h.context as { revision: number }).revision++ }],
    ['new editor instance', (h) => { h.environment.current = { ...h.context, ketcher: { ...h.context.ketcher } } }],
    ['new abort signal', (h) => { h.environment.current = { ...h.context, signal: new AbortController().signal } }],
    ['raw selection with same molecule membership', (h) => { h.model.selection!.atoms.reverse() }],
    ['empty raw metadata added', (h) => { h.model.selection!.texts = [] }],
    ['editor removed', (h) => { h.environment.current = null }],
  ]
  it.each(silentChanges.flatMap(([name, change]) => (['properties', 'hydrogens'] as const).map((stage) => ({ name, change, stage }))))('readCurrent fallback rejects $name at $stage without a notification', async ({ change, stage }) => {
    const h = harness(structure(benzene), ring())
    const delayed = gate(h, stage)
    const pending = h.controller.request()
    const id = loading(h).requestId
    await delayed.entered
    change(h)
    delayed.succeed()
    expect(await pending).toEqual({ status: 'discarded', requestId: id })
    expect(last(h)).toEqual({ status: 'idle', reason: 'source-changed' })
    expect(terminals(h)).toEqual([])
    if (stage === 'properties') expect(h.service.check).not.toHaveBeenCalled()
    expect(h.listeners.change.size + h.listeners.selectionChange.size).toBe(0)
  })

  it('rechecks current identity at the final synchronous publication boundary', async () => {
    const h = harness()
    // Keep every earlier checkpoint valid so only the final synchronous commit sees the source change.
    for (let i = 0; i < 5; i++) h.readCurrent.mockReturnValueOnce(h.context)
    h.readCurrent.mockReturnValue({ ...h.context, revision: 18 })
    expect((await h.controller.request()).status).toBe('discarded')
    expect(h.readCurrent).toHaveBeenCalledTimes(6)
    expect(h.service.toggleExplicitHydrogens).toHaveBeenCalledOnce()
    expect(h.states.map((state) => state.status)).toEqual(['loading', 'idle'])
    expect(last(h)).toEqual({ status: 'idle', reason: 'source-changed' })
  })

  it.each(['cancel', 'notify', 'silent-change'] as const)('handles synchronous onState loading reentrancy: %s', async (kind) => {
    const h = harness()
    h.onState.mockImplementation((state) => {
      h.states.push(state)
      if (state.status !== 'loading') return
      if (kind === 'cancel') h.controller.cancel()
      else if (kind === 'notify') h.notify()
      else h.environment.current = { ...h.context, revision: 18 }
    })
    expect((await h.controller.request()).status).toBe('discarded')
    noService(h)
    expect(terminals(h)).toEqual([])
    expect(last(h)).toEqual({ status: 'idle', reason: kind === 'cancel' ? 'cancelled' : 'source-changed' })
  })

  it.each(['success', 'failure'] as const)('an endpoint edit discards the old %s and publishes only the edited molecule', async (outcome) => {
    const h = harness(structure(chain(['C', 'C', 'O'])))
    const oldGate = gate(h, 'properties')
    const old = h.controller.request()
    await oldGate.entered
    h.model.struct.atoms.get(2)!.label = 'N'
    h.environment.current = { ...h.context, revision: 18 }
    h.emit('change')
    const edited: BasicChemicalProperties = { gross: 'C2 H7 N', 'molecular-weight': 45.0837,
      'monoisotopic-mass': 45.05784922955, 'mass-composition': 'C 53.28% H 15.65% N 31.07%' }
    h.service.calculate.mockImplementation(async ({ struct }) => {
      expect([...serializer.deserialize(struct).atoms.values()].map((atom) => atom.label)).toEqual(['C', 'C', 'N'])
      return response(edited)
    })
    h.service.toggleExplicitHydrogens.mockImplementation(async ({ struct }) => explicitHydrogens(struct, [0, 0, 0, 1, 1, 2, 2]))
    expect((await h.controller.request()).status).toBe('committed')
    const result = ready(h)
    expect(result.properties).toEqual(edited)
    expect(result.composition.elements).toEqual({ C: 2, N: 1, H: 7 })
    const states = [...h.states]
    if (outcome === 'success') oldGate.succeed(); else oldGate.fail()
    expect((await old).status).toBe('discarded')
    expect(h.states).toEqual(states)
    expect(terminals(h)).toEqual([result])
  })

  it('a new request alone invalidates the old request even with identical source and selection', async () => {
    const h = harness()
    const delayed = gate(h, 'properties')
    const old = h.controller.request()
    const oldId = loading(h).requestId
    await delayed.entered
    const latest = await h.controller.request()
    const result = ready(h)
    delayed.fail()
    expect(await old).toEqual({ status: 'discarded', requestId: oldId })
    expect(latest).toEqual({ status: 'committed', requestId: result.requestId })
    expect(result.requestId).toBeGreaterThan(oldId)
    expect(terminals(h)).toEqual([result])
  })
})

describe('chemical properties: per-window lifetime and subscriptions', () => {
  it('blocks a new request reentered synchronously from the closed-state callback', async () => {
    const h = harness()
    await h.controller.request()
    let reentered: ReturnType<typeof h.controller.request> | undefined
    h.onState.mockImplementation((state) => {
      h.states.push(state)
      if (state.status === 'idle' && state.reason === 'closed') reentered = h.controller.request()
    })
    h.controller.dispose()
    expect((await reentered)?.status).toBe('discarded')
    expect(h.listeners.change.size + h.listeners.selectionChange.size).toBe(0)
    expect(h.invalidations.size).toBe(0)
    expect(last(h)).toEqual({ status: 'idle', reason: 'closed' })
  })

  it('accepts a synchronous initial subscribeInvalidation callback safely', async () => {
    const h = harness(structure(benzene), null, true)
    expect(h.subscribeInvalidation).toHaveBeenCalledOnce()
    expect(h.states).toEqual([])
    expect((await h.controller.request()).status).toBe('committed')
    ready(h)
    h.notify()
    expect(last(h)).toEqual({ status: 'idle', reason: 'source-changed' })
    h.controller.dispose()
    expect(h.unsubscribe).toHaveBeenCalledOnce()
  })

  it.each(['change', 'selectionChange', 'external', 'abort', 'cancel', 'close'] as const)('clears an already displayed result immediately on %s', async (event) => {
    const h = harness()
    await h.controller.request()
    ready(h)
    if (event === 'change' || event === 'selectionChange') h.emit(event)
    else if (event === 'external') h.notify()
    else if (event === 'abort') h.abort.abort()
    else if (event === 'cancel') h.controller.cancel()
    else h.controller.dispose()
    expect(last(h)).toEqual({ status: 'idle', reason: event === 'cancel' ? 'cancelled' : event === 'close' ? 'closed' : 'source-changed' })
    noResult(last(h))
    expect(h.listeners.change.size + h.listeners.selectionChange.size).toBe(0)
  })

  it('replaces displayed properties with a clean loading state while a new request waits', async () => {
    const h = harness()
    await h.controller.request()
    const delayed = gate(h, 'properties')
    const pending = h.controller.request()
    await delayed.entered
    noResult(loading(h))
    delayed.succeed()
    expect((await pending).status).toBe('committed')
    ready(h)
  })

  it('keeps requests and cancellation independent across two windows using the same editor', async () => {
    const h = harness()
    const delayed = gate(h, 'properties')
    const first = h.controller.request()
    await delayed.entered
    const second = h.openWindow()
    expect((await second.controller.request()).status).toBe('committed')
    const shown = ready(second)
    expect(h.listeners.change.size).toBe(2)
    expect(h.invalidations.size).toBe(2)
    h.controller.cancel()
    expect(last(second)).toBe(shown)
    expect(h.listeners.change.size).toBe(1)
    delayed.succeed()
    expect((await first).status).toBe('discarded')
    expect(terminals(h)).toEqual([])
    expect(terminals(second)).toEqual([shown])
    h.notify()
    expect(last(second)).toEqual({ status: 'idle', reason: 'source-changed' })
  })

  it('allows two still-valid windows to commit in reverse order without a shared request generation', async () => {
    const h = harness()
    const delayed = gate(h, 'hydrogens')
    const first = h.controller.request()
    const firstId = loading(h).requestId
    await delayed.entered
    const second = h.openWindow()
    const secondCompletion = await second.controller.request()
    expect(secondCompletion).toEqual({ status: 'committed', requestId: firstId })
    const secondResult = ready(second)
    delayed.succeed()
    expect(await first).toEqual({ status: 'committed', requestId: firstId })
    expect(ready(h).properties).toEqual(benzeneProperties)
    expect(terminals(h)).toHaveLength(1)
    expect(terminals(second)).toEqual([secondResult])
    expect(h.listeners.change.size).toBe(2)
    h.controller.dispose()
    expect(h.listeners.change.size).toBe(1)
    expect(last(second)).toBe(secondResult)
  })

  it.each(['success', 'failure'] as const)('a closed/reopened window cannot receive the old window %s even when request IDs restart', async (outcome) => {
    const h = harness()
    const delayed = gate(h, 'hydrogens')
    const pending = h.controller.request()
    const oldId = loading(h).requestId
    await delayed.entered
    h.controller.dispose()
    const closed = [...h.states]
    const reopened = h.openWindow()
    const completion = await reopened.controller.request()
    expect(completion).toEqual({ status: 'committed', requestId: oldId })
    const result = ready(reopened)
    if (outcome === 'success') delayed.succeed(); else delayed.fail()
    expect(await pending).toEqual({ status: 'discarded', requestId: oldId })
    expect(h.states).toEqual(closed)
    expect(terminals(reopened)).toEqual([result])
    expect(h.invalidations.size).toBe(1)
  })

  it('returns the exact selectionChange payload and removes the exact editor/abort subscriptions', async () => {
    const h = harness()
    const addAbort = vi.spyOn(h.abort.signal, 'addEventListener')
    const removeAbort = vi.spyOn(h.abort.signal, 'removeEventListener')
    await h.controller.request()
    expect(h.editor.subscribe.mock.calls.map(([event]) => event)).toEqual(['change', 'selectionChange'])
    const selectionCallback = h.editor.subscribe.mock.calls[1][1]
    const structureCallback = h.editor.subscribe.mock.calls[0][1]
    const payload = { atoms: [2], bonds: [], marker: {} }
    expect(h.emit('selectionChange', payload)).toEqual([payload])
    expect(selectionCallback(payload)).toBe(payload)
    expect(structureCallback(payload)).toBe(payload)
    expect(h.editor.unsubscribe.mock.calls).toEqual([['change', structureCallback], ['selectionChange', selectionCallback]])
    expect(addAbort).toHaveBeenCalledExactlyOnceWith('abort', structureCallback)
    expect(removeAbort).toHaveBeenCalledExactlyOnceWith('abort', structureCallback)
    const before = [...h.states]
    h.emit('change', payload)
    h.abort.abort()
    expect(h.states).toEqual(before)
    h.controller.dispose()
    h.controller.dispose()
    expect(h.unsubscribe).toHaveBeenCalledOnce()
    expect(h.invalidations.size).toBe(0)
    expect(h.editor.unsubscribe).toHaveBeenCalledTimes(2)
    const closed = [...h.states]
    expect((await h.controller.request()).status).toBe('discarded')
    h.controller.cancel()
    h.controller.invalidate()
    h.notify()
    expect(h.states).toEqual(closed)
  })

  it('detaches replaced subscriptions and ignores a retained callback from an older request', async () => {
    const h = harness()
    await h.controller.request()
    const stale = h.editor.subscribe.mock.calls[1][1]
    await h.controller.request()
    const result = ready(h)
    expect(h.listeners.change.size).toBe(1)
    expect(h.listeners.selectionChange.size).toBe(1)
    expect(h.editor.unsubscribe.mock.calls).toEqual(h.editor.subscribe.mock.calls.slice(0, 2))
    const payload = { atoms: [] }
    expect(stale(payload)).toBe(payload)
    expect(last(h)).toBe(result)
    h.controller.dispose()
    expect(h.editor.unsubscribe.mock.calls).toEqual(h.editor.subscribe.mock.calls)
  })

  it('does not call the engine or publish loading when the source is already aborted', async () => {
    const h = harness()
    h.abort.abort()
    expect((await h.controller.request()).status).toBe('discarded')
    expect(h.states).toEqual([{ status: 'idle', reason: 'source-changed' }])
    noService(h)
    expect(h.listeners.change.size + h.listeners.selectionChange.size).toBe(0)
  })
})
