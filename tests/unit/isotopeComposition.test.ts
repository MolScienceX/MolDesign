import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { getIsotopeComposition, type IsotopeCompositionService } from '../../packages/core/src/ketcher/isotopeComposition'
import { calculateIsotopeDistribution } from '../../packages/core/src/services/check/isotopeDistribution'

type Atom = { label: string; isotope?: number; charge?: number; implicitHCount?: number; radical?: number }
function ket(atoms: Atom[], bonds: number[][] = atoms.slice(1).map((_, i) => [i, i + 1])) {
  return JSON.stringify({ root: { nodes: [{ $ref: 'mol0' }] }, mol0: {
    type: 'molecule', atoms, bonds: bonds.map((atoms) => ({ type: 1, atoms })),
  } })
}
function hydrogens(source: string, attachments: number[]) {
  const doc = JSON.parse(source)
  for (const parent of attachments) {
    const id = doc.mol0.atoms.push({ label: 'H' }) - 1
    doc.mol0.bonds.push({ type: 1, atoms: [parent, id] })
  }
  return JSON.stringify(doc)
}
function engine(gross: string, outputs: string[] = []) {
  const check = vi.fn().mockResolvedValue({})
  const calculate = vi.fn().mockResolvedValue({ gross })
  const toggleExplicitHydrogens = vi.fn()
  for (const struct of outputs) toggleExplicitHydrogens.mockResolvedValueOnce({ struct, format: 'chemical/x-indigo-ket' })
  return { check, calculate, toggleExplicitHydrogens } satisfies IsotopeCompositionService
}
const ethanol = ket([{ label: 'C' }, { label: 'C' }, { label: 'O' }])
const ethanolExpanded = hydrogens(ethanol, [0, 0, 0, 1, 1, 2])

// These service doubles test boundary failures; the separate browser proof exercises the real pooled service.
describe('KET isotope composition snapshot adapter', () => {
  it('accepts the unstripped editor benzene snapshot from independent review', async () => {
    const source = readFileSync(new URL('../fixtures/isotope-editor-benzene.json', import.meta.url), 'utf8')
    const service = engine('C6 H6', [hydrogens(source, [0, 1, 2, 3, 4, 5])])
    const composition = await getIsotopeComposition(source, service)
    expect(composition).toMatchObject({ kind: 'known', elements: { C: 6, H: 6 } })
    const distribution = calculateIsotopeDistribution(composition)
    expect(distribution.status).toBe('ok')
    if (distribution.status !== 'ok') throw new Error(distribution.status)
    expect(distribution.peaks[0].mass).toBeCloseTo(78.04695019338, 9)
    expect(distribution.peaks[0].relativeIntensity).toBe(100)
    expect(service.check.mock.calls[0][0].struct).toBe(source)
    expect(service.calculate.mock.calls[0][0].struct).toBe(source)
  })

  it('accepts the unstripped empty editor snapshot without invoking the engine', async () => {
    const source = readFileSync(new URL('../fixtures/isotope-editor-empty.json', import.meta.url), 'utf8')
    const service = engine('')
    const composition = await getIsotopeComposition(source, service)
    expect(composition).toMatchObject({ kind: 'known', elements: {}, charge: 0 })
    expect(calculateIsotopeDistribution(composition).status).toBe('empty-composition')
    expect(service.check).not.toHaveBeenCalled()
  })

  it.each([
    { ket_version: '3.0.0' }, { ket_version: 2 }, { unexpected: [] },
    { root: { nodes: [], connections: [{}] } }, { root: { nodes: [], templates: [{}] } },
    { root: { nodes: [], connections: null } }, { root: { nodes: [], templates: {} } },
    { root: { nodes: [], unexpected: [] } },
  ])('refuses nonempty or unverified metadata: %j', async (metadata) => {
    const source = JSON.stringify({ root: { nodes: [] }, ...metadata })
    expect(await getIsotopeComposition(source, engine(''))).toMatchObject({ kind: 'unknown', reason: 'unsupported-node' })
  })

  it('does not treat absent implicitHCount as zero, and sends the original snapshot to check/calculate', async () => {
    const service = engine('C2 H6 O', [ethanolExpanded])
    const input = ethanol
    const result = await getIsotopeComposition(input, service)
    expect(result).toMatchObject({ kind: 'known', charge: 0, elements: { C: 2, O: 1, H: 6 },
      fixedIsotopes: [], hydrogens: { implicit: 6, explicit: 0, fixed: 0 } })
    expect(service.check.mock.calls[0][0].struct).toBe(input)
    expect(service.calculate).toHaveBeenCalledWith({ struct: input, properties: ['gross'] }, { 'gross-formula-add-isotopes': false })
    expect(input).toBe(ethanol)
    expect(calculateIsotopeDistribution(result).status).toBe('ok')
  })

  it('requires six hydrogens for benzene', async () => {
    const graph = JSON.parse(ket(Array.from({ length: 6 }, () => ({ label: 'C' })), [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 0]]))
    graph.mol0.bonds.forEach((bond: { type: number }) => { bond.type = 4 })
    const source = JSON.stringify(graph)
    const service = engine('C6 H6', [hydrogens(source, [0, 1, 2, 3, 4, 5])])
    expect(await getIsotopeComposition(source, service)).toMatchObject({ kind: 'known', elements: { C: 6, H: 6 } })
  })

  it('preserves fixed carbon-13 independently of the unlabelled total formula', async () => {
    const source = ket([{ label: 'C', isotope: 13 }, { label: 'C' }, { label: 'O' }])
    const service = engine('C2 H6 O', [hydrogens(source, [0, 0, 0, 1, 1, 2])])
    expect(await getIsotopeComposition(source, service)).toMatchObject({ kind: 'known', elements: { C: 1, H: 6, O: 1 },
      fixedIsotopes: [{ element: 'C', massNumber: 13, count: 1 }] })
  })

  it('can verify expansion after auto first folds mixed explicit hydrogens', async () => {
    const original = ket([{ label: 'C' }, { label: 'C', isotope: 13 }, { label: 'H' }, { label: 'D' }], [[0, 1], [0, 2], [0, 3]])
    const folded = ket([{ label: 'C' }, { label: 'C', isotope: 13 }, { label: 'D' }], [[0, 1], [0, 2]])
    const expanded = hydrogens(folded, [0, 0, 1, 1, 1])
    const service = engine('C2 H6', [folded, expanded])
    const result = await getIsotopeComposition(original, service)
    expect(result).toMatchObject({ kind: 'known', elements: { C: 1, H: 5 },
      fixedIsotopes: [{ element: 'C', massNumber: 13, count: 1 }, { element: 'H', massNumber: 2, count: 1 }],
      hydrogens: { implicit: 4, explicit: 1, fixed: 1 } })
    expect(service.toggleExplicitHydrogens.mock.calls.map(([request]) => request.struct)).toEqual([original, folded])
  })

  it.each([{ label: 'D' }, { label: 'H', isotope: 2 }, { label: 'H', isotope: 1 }])('keeps explicit labelled hydrogen out of natural counts: %j', async (hydrogen) => {
    const source = ket([{ label: 'O' }, { label: 'C' }, hydrogen], [[0, 1], [0, 2]])
    const service = engine('C H4 O', [hydrogens(source, [1, 1, 1])])
    expect(await getIsotopeComposition(source, service)).toMatchObject({ kind: 'known', elements: { O: 1, C: 1, H: 3 },
      fixedIsotopes: [{ element: 'H', massNumber: hydrogen.label === 'D' ? 2 : hydrogen.isotope, count: 1 }],
      hydrogens: { implicit: 3, explicit: 0, fixed: 1 } })
  })

  it('does not toggle an already complete explicit graph', async () => {
    const service = engine('C2 H6 O')
    expect(await getIsotopeComposition(ethanolExpanded, service)).toMatchObject({ kind: 'known', hydrogens: { implicit: 0, explicit: 6, fixed: 0 } })
    expect(service.toggleExplicitHydrogens).not.toHaveBeenCalled()
  })

  it.each(['Cl', 'Br'])('counts halogen %s without changing existing distribution status', async (label) => {
    const source = ket([{ label }, { label: 'C' }, { label }])
    const result = await getIsotopeComposition(source, engine(`C H2 ${label}2`, [hydrogens(source, [1, 1])]))
    expect(result).toMatchObject({ kind: 'known', elements: { C: 1, H: 2, [label]: 2 } })
    expect(calculateIsotopeDistribution(result).status).toBe('ok')
  })

  it.each([0, 1, -1])('F-054 validates a doublet without neutralizing charge %i', async charge => {
    const source = ket([{ label: 'C', radical: 2, charge }])
    const n = charge ? 2 : 3
    const service = engine('C H' + n, [hydrogens(source, Array(n).fill(0))])
    service.check.mockResolvedValueOnce({ radicals: 'Structure contains radicals: (0)' })
    const composition = await getIsotopeComposition(source, service)
    expect(composition).toMatchObject({ kind: 'known', charge, elements: { C: 1, H: n } })
    expect(calculateIsotopeDistribution(composition).status).toBe(charge ? 'non-neutral' : 'ok')
  })

  it('F-054 rejects unexpected radical flags, invalid valence and a lost radical during hydrogen expansion', async () => {
    const source = ket([{ label: 'C', radical: 2 }])
    const service = engine('C H3', [hydrogens(ket([{ label: 'C' }]), [0, 0, 0])])
    service.check.mockResolvedValueOnce({ radicals: 'present', valence: 'unusual valence' })
    expect(await getIsotopeComposition(source, service)).toMatchObject({ kind: 'unknown', reason: 'invalid-valence' })
    expect(await getIsotopeComposition(source, service)).toMatchObject({ kind: 'unknown', reason: 'composition-mismatch' })
    service.check.mockResolvedValueOnce({ radicals: 'unexpected' })
    expect(await getIsotopeComposition(ethanol, service)).toMatchObject({ kind: 'unknown', reason: 'query-features' })
    expect(await getIsotopeComposition(ket([{ label: 'C', radical: 9 }]), service)).toMatchObject({ kind: 'unknown', reason: 'unsupported-atom' })
  })

  it('preserves nonzero charge for the numerical non-neutral result', async () => {
    const source = ket([{ label: 'N', charge: 1 }])
    const result = await getIsotopeComposition(source, engine('H4 N', [hydrogens(source, [0, 0, 0, 0])]))
    expect(result).toMatchObject({ kind: 'known', charge: 1 })
    expect(calculateIsotopeDistribution(result).status).toBe('non-neutral')
  })

  it('passes empty and missing-data inputs to their distinguishable numerical statuses', async () => {
    const emptyService = engine('')
    expect(calculateIsotopeDistribution(await getIsotopeComposition(ket([]), emptyService)).status).toBe('empty-composition')
    expect(emptyService.check).not.toHaveBeenCalled()
    const xenon = await getIsotopeComposition(ket([{ label: 'Xe' }]), engine('Xe'))
    expect(xenon.kind).toBe('known')
    expect(calculateIsotopeDistribution(xenon).status).toBe('missing-isotope-data')
  })

  it('leaves combinatorial limits to the sealed numerical layer', async () => {
    const source = ket([...Array.from({ length: 100 }, () => ({ label: 'C' })), ...Array.from({ length: 20 }, () => ({ label: 'O' }))])
    const result = await getIsotopeComposition(source, engine('C100 H202 O20', [hydrogens(source, Array.from({ length: 202 }, (_, i) => i % 100))]))
    expect(result.kind).toBe('known')
    expect(calculateIsotopeDistribution(result).status).toBe('limit-exceeded')
  })

  it('recomputes after a terminal group edit and recovers after an engine failure', async () => {
    const service = engine('C2 H6 O', [ethanolExpanded])
    service.check.mockRejectedValueOnce(new Error('worker rejected input'))
    expect(await getIsotopeComposition(ethanol, service)).toMatchObject({ kind: 'unknown', reason: 'engine-error' })
    expect(await getIsotopeComposition(ethanol, service)).toMatchObject({ kind: 'known', elements: { C: 2, H: 6, O: 1 } })
    const amine = ket([{ label: 'C' }, { label: 'C' }, { label: 'N' }])
    service.calculate.mockResolvedValueOnce({ gross: 'C2 H7 N' })
    service.toggleExplicitHydrogens.mockResolvedValueOnce({ struct: hydrogens(amine, [0, 0, 0, 1, 1, 2, 2]) })
    expect(await getIsotopeComposition(amine, service)).toMatchObject({ kind: 'known', elements: { C: 2, H: 7, N: 1 } })
    expect(amine).toBe(ket([{ label: 'C' }, { label: 'C' }, { label: 'N' }]))
  })
})

describe('uncertain KET composition rejects before making a curve', () => {
  it.each([
    { label: '*' }, { type: 'atom-list', elements: ['C', 'N'] }, { type: 'rg-label', $refs: ['rg1'] },
    { label: 'C', queryProperties: { aromaticity: 'aromatic' } }, { label: 'C', hCount: 1 },
    { label: 'C', ringBondCount: 1 }, { label: 'C', substitutionCount: 1 }, { label: 'C', unsaturatedAtom: true },
  ])('rejects original query data even if an engine could silently drop it: %j', async (atom) => {
    const source = JSON.stringify({ root: { nodes: [{ type: 'molecule', atoms: [atom] }] } })
    const service = engine('C H4')
    expect(await getIsotopeComposition(source, service)).toMatchObject({ kind: 'unknown', reason: 'query-features' })
    expect(service.check).not.toHaveBeenCalled()
  })

  it.each(['SRU', 'MUL', 'SUP'])('rejects S-group %s instead of guessing a repetition count or abbreviation', async (type) => {
    const source = JSON.parse(ethanol)
    source.mol0.sgroups = [{ type, atoms: [0, 1] }]
    expect(await getIsotopeComposition(JSON.stringify(source), engine('C2 H6 O'))).toMatchObject({ kind: 'unknown', reason: 'variable-composition' })
  })

  it.each(['arrow', 'multi-tailed-arrow', 'plus'])('rejects reaction node %s', async (type) => {
    const source = JSON.parse(ethanol)
    source.root.nodes.push({ type })
    expect(await getIsotopeComposition(JSON.stringify(source), engine('C2 H6 O'))).toMatchObject({ kind: 'unknown', reason: 'reaction' })
  })

  it('counts connected components rather than assuming one molecule node means one molecule', async () => {
    const source = ket([{ label: 'C' }, { label: 'O' }], [])
    const result = await getIsotopeComposition(source, engine('C H4; H2 O'))
    expect(result).toMatchObject({ kind: 'unknown', reason: 'multiple-components', componentCount: 2 })
    expect(calculateIsotopeDistribution(result).status).toBe('unknown-composition')
  })

  it('does not combine separate molecule references', async () => {
    const source = JSON.parse(ethanol)
    source.root.nodes.push({ $ref: 'mol1' })
    source.mol1 = { type: 'molecule', atoms: [{ label: 'O' }] }
    expect(await getIsotopeComposition(JSON.stringify(source), engine('C2 H6 O; H2 O'))).toMatchObject({ kind: 'unknown', reason: 'multiple-components', componentCount: 2 })
  })

  it('ignores drawing-only text, image and shape nodes without altering input bytes', async () => {
    const source = JSON.parse(ethanol)
    source.root.nodes.push({ type: 'text', data: {} }, { type: 'image', data: {} }, { type: 'simpleObject', data: {} })
    const input = JSON.stringify(source, null, 2)
    expect(await getIsotopeComposition(input, engine('C2 H6 O', [ethanolExpanded]))).toMatchObject({ kind: 'known' })
    expect(input).toBe(JSON.stringify(source, null, 2))
  })

  it.each(['bad json', '{}', '{"root":{"nodes":[{"$ref":"missing"}]}}'])('rejects malformed KET: %s', async (source) => {
    expect(await getIsotopeComposition(source, engine('C'))).toMatchObject({ kind: 'unknown', reason: 'invalid-ket' })
  })

  it.each(['C2 H6 O; H2 O', 'C2 H0 O', 'C2 H6 O+', 'C2H6O.C', '[13C]CH6O', 'C2 H9007199254740992 O'])('does not trust ambiguous formula %s', async (gross) => {
    expect(await getIsotopeComposition(ethanol, engine(gross))).toMatchObject({ kind: 'unknown', reason: 'composition-mismatch' })
  })

  it('rejects engine-check issues before interpreting the formula', async () => {
    const service = engine('C2 H6 O')
    service.check.mockResolvedValueOnce({ valence: 'Invalid valence at atom 0' })
    expect(await getIsotopeComposition(ethanol, service)).toMatchObject({ kind: 'unknown', reason: 'invalid-valence' })
    expect(service.calculate).not.toHaveBeenCalled()
  })

  it.each([false, 0, [], null, { valence: false }])('rejects an invalid engine-check response: %j', async (response) => {
    const service = engine('C2 H6 O', [ethanolExpanded])
    service.check.mockResolvedValueOnce(response)
    expect(await getIsotopeComposition(ethanol, service)).toMatchObject({ kind: 'unknown', reason: 'engine-error' })
    expect(service.calculate).not.toHaveBeenCalled()
  })

  it('rejects an allegedly expanded graph that still declares implicit hydrogen', async () => {
    const source = ket([{ label: 'C', implicitHCount: 4 }])
    expect(await getIsotopeComposition(source, engine('C H4', [hydrogens(source, [0, 0, 0, 0])]))).toMatchObject({
      kind: 'unknown', reason: 'hydrogen-count-unresolved',
    })
  })

  it.each(['DAT', 'GEN'])('allows count-preserving S-group %s with engine verification', async (type) => {
    const graph = JSON.parse(ethanol)
    graph.mol0.sgroups = [{ type, atoms: [0, 1], fieldName: 'annotation', fieldData: 'sample' }]
    const source = JSON.stringify(graph)
    expect(await getIsotopeComposition(source, engine('C2 H6 O', [hydrogens(source, [0, 0, 0, 1, 1, 2])]))).toMatchObject({
      kind: 'known', elements: { C: 2, H: 6, O: 1 },
    })
  })

  it('rejects gross-formula heavy-atom loss rather than recovering labels from that formula', async () => {
    expect(await getIsotopeComposition(ethanol, engine('C H6 O'))).toMatchObject({ kind: 'unknown', reason: 'composition-mismatch' })
  })

  it('does not assume repeated auto calls eventually unfold', async () => {
    const service = engine('C2 H6 O', [ethanol, ethanol])
    expect(await getIsotopeComposition(ethanol, service)).toMatchObject({ kind: 'unknown', reason: 'hydrogen-count-unresolved' })
    expect(service.toggleExplicitHydrogens).toHaveBeenCalledTimes(2)
  })

  it('rejects lost fixed labels during conversion', async () => {
    const labelled = ket([{ label: 'C', isotope: 13 }, { label: 'C' }, { label: 'O' }])
    expect(await getIsotopeComposition(labelled, engine('C2 H6 O', [ethanolExpanded]))).toMatchObject({ kind: 'unknown', reason: 'composition-mismatch' })
  })

  it('rejects a contradictory explicit implicit-hydrogen annotation', async () => {
    const source = ket([{ label: 'C', implicitHCount: 9 }, { label: 'C' }, { label: 'O' }])
    expect(await getIsotopeComposition(source, engine('C2 H6 O'))).toMatchObject({ kind: 'unknown', reason: 'composition-mismatch' })
  })
})
