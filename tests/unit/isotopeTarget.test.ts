import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { Atom, Bond, KetSerializer, RxnArrow, RxnArrowMode, RxnPlus, SGroup, Struct, Vec2, type Ketcher } from 'ketcher-core'
import { getIsotopeTarget, type IsotopeTargetOrigin, type IsotopeTargetResult } from '../../packages/core/src/ketcher/isotopeTarget'

type Selection = Record<string, number[]>
type Molecule = {
  type: string
  atoms: Array<{ label: string; location: number[]; isotope?: number; charge?: number }>
  bonds: Array<{ type: number; atoms: number[]; stereo?: number }>
}
const serializer = new KetSerializer()
const benzene = (JSON.parse(readFileSync(new URL('../fixtures/isotope-editor-benzene.json', import.meta.url), 'utf8')) as { mol0: Molecule }).mol0
const ringAtoms = [0, 1, 2, 3, 4, 5]
const ringBonds = [0, 1, 2, 3, 4, 5]
const ethanolAtoms = [6, 7, 8]
const ethanolBonds = [6, 7]
const origin = (): IsotopeTargetOrigin => ({ tabId: 'tab-A', documentId: 'document-A', revision: 17, selectionRevision: 23 })

function chain(labels: string[], x = 0): Molecule {
  return {
    type: 'molecule',
    atoms: labels.map((label, i) => ({ label, location: [x + i, 0, 0] })),
    bonds: labels.slice(1).map((_, i) => ({ type: 1, atoms: [i, i + 1] })),
  }
}
function fromMolecules(...molecules: Molecule[]): Struct {
  return serializer.deserialize(JSON.stringify({
    root: { nodes: molecules.map((_, i) => ({ $ref: `mol${i}` })) },
    ...Object.fromEntries(molecules.map((molecule, i) => [`mol${i}`, molecule])),
  }))
}
function twoMolecules(): Struct {
  return fromMolecules(benzene, chain(['C', 'C', 'O'], 25))
}
function all(struct: Struct): Selection {
  return { atoms: [...struct.atoms.keys()], bonds: [...struct.bonds.keys()] }
}
// Only the editor getters are mocked: traversal, cloning and KET round trips use installed Ketcher.
function capture(struct: Struct, selection: Selection | null = null, sourceOrigin = origin()): IsotopeTargetResult {
  const editor = { struct: vi.fn(() => struct), selection: vi.fn(() => selection) }
  const result = getIsotopeTarget(editor as unknown as Pick<Ketcher['editor'], 'struct' | 'selection'>, sourceOrigin)
  expect(editor.struct).toHaveBeenCalledExactlyOnceWith()
  expect(editor.selection).toHaveBeenCalledExactlyOnceWith()
  expect(result.origin).toEqual(sourceOrigin)
  expect(result.origin).not.toBe(sourceOrigin)
  expect(result).not.toBeInstanceOf(Promise)
  return result
}
function ready(result: IsotopeTargetResult) {
  expect(result.status, JSON.stringify(result)).toBe('ready')
  if (result.status !== 'ready') throw new Error(JSON.stringify(result))
  return result
}
function rejected(result: IsotopeTargetResult, status: IsotopeTargetResult['status'], componentCount?: number) {
  expect(result.status, JSON.stringify(result)).toBe(status)
  expect(result).toHaveProperty('detail', expect.any(String))
  if (componentCount !== undefined) expect(result.componentCount).toBe(componentCount)
  expect(result).not.toHaveProperty('ket')
  expect(result).not.toHaveProperty('sourceKet')
  expect(result).not.toHaveProperty('atomIds')
}
// Compare chemistry with an independently supplied original-ID order, not a serializer/clone as the oracle.
function graph(struct: Struct, atomIds = [...struct.atoms.keys()], bondIds = [...struct.bonds.keys()]) {
  return {
    atoms: atomIds.map((id) => {
      const atom = struct.atoms.get(id)!
      return { label: atom.label, isotope: atom.isotope, charge: atom.charge, stereoLabel: atom.stereoLabel }
    }),
    bonds: bondIds.map((id) => {
      const bond = struct.bonds.get(id)!
      return { begin: atomIds.indexOf(bond.begin), end: atomIds.indexOf(bond.end), type: bond.type, stereo: bond.stereo }
    }),
  }
}
function addGroup(struct: Struct, type: string, atoms: number[]): SGroup {
  const group = new SGroup(type)
  group.atoms = [...atoms]
  group.id = struct.sgroups.add(group)
  for (const id of atoms) struct.atoms.get(id)?.sgs.add(group.id)
  struct.sGroupForest.insert(group, -1, [])
  return group
}

describe('getIsotopeTarget: exact original atom and bond membership', () => {
  it('returns an empty document snapshot without a selection', () => {
    const result = capture(new Struct())
    expect(result).toMatchObject({ status: 'empty', scope: 'document', atomIds: [], bondIds: [], componentCount: 0, selection: {} })
    if (result.status !== 'empty') throw new Error(JSON.stringify(result))
    expect(result.ket).toBe(result.sourceKet)
    const decoded = serializer.deserialize(result.ket)
    expect(decoded.atoms.size).toBe(0)
    expect(decoded.bonds.size).toBe(0)
  })

  it('accepts one isolated atom constructed with the real Struct and Atom', () => {
    const struct = new Struct()
    const atomId = struct.atoms.add(new Atom({ label: 'He', pp: new Vec2(2, 3) }))
    const result = ready(capture(struct))
    expect(result).toMatchObject({ scope: 'document', atomIds: [atomId], bondIds: [], componentCount: 1 })
    expect(graph(serializer.deserialize(result.ket))).toEqual(graph(struct))
  })

  it.each<Selection | null>([null, {}, { atoms: [], bonds: [], texts: [] }])('accepts a single benzene with no effective selection: %j', (selection) => {
    const struct = fromMolecules(benzene)
    const result = ready(capture(struct, selection))
    expect(result.scope).toBe('document')
    expect(result.componentCount).toBe(1)
    expect([...result.atomIds].sort()).toEqual(ringAtoms)
    expect(result.bondIds).toEqual(ringBonds)
    expect(result.ket).toBe(result.sourceKet)
    expect(graph(serializer.deserialize(result.ket))).toEqual(graph(struct))
  })

  it.each<[string, Selection | null, IsotopeTargetResult['status']]>([
    ['no selection', null, 'selection-required'],
    ['empty arrays', { atoms: [], bonds: [] }, 'selection-required'],
    ['one atom', { atoms: [0] }, 'partial-selection'],
    ['one bond without its endpoints', { bonds: [0] }, 'partial-selection'],
    ['one bond and its endpoints', { atoms: [0, 2], bonds: [0] }, 'partial-selection'],
    ['half a ring', { atoms: [0, 2, 4], bonds: [0, 2] }, 'partial-selection'],
    ['all ring atoms but no bonds', { atoms: ringAtoms }, 'partial-selection'],
    ['all ring bonds but no atoms', { bonds: ringBonds }, 'partial-selection'],
    ['all ring atoms missing one ring bond', { atoms: ringAtoms, bonds: [0, 1, 2, 3, 4] }, 'partial-selection'],
    ['all ring bonds missing one atom', { atoms: [0, 1, 2, 3, 4], bonds: ringBonds }, 'partial-selection'],
    ['all of both molecules', { atoms: [...ringAtoms, ...ethanolAtoms], bonds: [...ringBonds, ...ethanolBonds] }, 'multiple-selection'],
    ['full benzene plus a partial ethanol atom', { atoms: [...ringAtoms, 6], bonds: ringBonds }, 'multiple-selection'],
    ['full benzene plus a partial ethanol bond', { atoms: ringAtoms, bonds: [...ringBonds, 6] }, 'multiple-selection'],
    ['atoms in two components', { atoms: [0, 6] }, 'multiple-selection'],
  ])('rejects two-molecule canvas: %s', (_name, selection, status) => {
    const before = structuredClone(selection)
    const result = capture(twoMolecules(), selection)
    rejected(result, status, 2)
    expect(selection).toEqual(before)
    expect(result.selection).toEqual(selection ?? {})
  })

  it.each([
    ['benzene', ringAtoms, ringBonds],
    ['ethanol', ethanolAtoms, ethanolBonds],
  ] as const)('extracts exactly the fully selected %s and retains the whole source snapshot', (_name, atoms, bonds) => {
    const struct = twoMolecules()
    const result = ready(capture(struct, { atoms: [...atoms], bonds: [...bonds] }))
    expect(result).toMatchObject({ scope: 'selection', componentCount: 2, bondIds: bonds })
    expect([...result.atomIds].sort()).toEqual(atoms)
    expect(graph(serializer.deserialize(result.ket))).toEqual(graph(struct, [...atoms], [...bonds]))
    expect(graph(serializer.deserialize(result.sourceKet))).toEqual(graph(struct))
    expect(result.ket).not.toBe(result.sourceKet)
  })

  it('does not silently expand a single-document ring when every atom but one bond is selected', () => {
    rejected(capture(fromMolecules(benzene), { atoms: ringAtoms, bonds: ringBonds.slice(1) }), 'partial-selection', 1)
  })

  it('uses membership rather than selection order or duplicate IDs', () => {
    const struct = twoMolecules()
    const selection = { atoms: [8, 6, 7, 6], bonds: [7, 6, 7], texts: [] }
    const result = ready(capture(struct, selection))
    expect([...result.atomIds].sort()).toEqual(ethanolAtoms)
    expect(result.bondIds).toEqual(ethanolBonds)
    expect(result.selection).toEqual(selection)
    expect(graph(serializer.deserialize(result.ket))).toEqual(graph(struct, ethanolAtoms, ethanolBonds))
  })

  it('counts disconnected components within one input KET molecule node', () => {
    const molecule = chain(['C', 'C', 'O', 'N', 'N'])
    molecule.bonds = [{ type: 1, atoms: [0, 1] }, { type: 1, atoms: [1, 2] }, { type: 1, atoms: [3, 4] }]
    const struct = fromMolecules(molecule)
    rejected(capture(struct), 'selection-required', 2)
    rejected(capture(struct, all(struct)), 'multiple-selection', 2)
    const result = ready(capture(struct, { atoms: [3, 4], bonds: [2] }))
    expect(result).toMatchObject({ atomIds: [3, 4], bondIds: [2], componentCount: 2, scope: 'selection' })
    expect(graph(serializer.deserialize(result.ket))).toEqual(graph(struct, [3, 4], [2]))
  })

  it('uses sparse pool IDs after deletion even for chemically identical, exactly overlapping molecules', () => {
    const molecule = chain(['C', 'C', 'O'])
    const struct = fromMolecules(molecule, molecule, molecule)
    for (const id of [3, 4, 5]) struct.atoms.delete(id)
    for (const id of [2, 3]) struct.bonds.delete(id)
    struct.initHalfBonds()
    struct.initNeighbors()
    expect([...struct.atoms.keys()]).toEqual([0, 1, 2, 6, 7, 8])
    expect([...struct.bonds.keys()]).toEqual([0, 1, 4, 5])
    expect(graph(struct, [0, 1, 2], [0, 1])).toEqual(graph(struct, [6, 7, 8], [4, 5]))
    expect([0, 1, 2].map((id) => struct.atoms.get(id)!.pp)).toEqual([6, 7, 8].map((id) => struct.atoms.get(id)!.pp))
    const result = ready(capture(struct, { atoms: [6, 7, 8], bonds: [4, 5] }))
    expect(result).toMatchObject({ atomIds: [6, 7, 8], bondIds: [4, 5], componentCount: 2 })
    expect([...serializer.deserialize(result.sourceKet).atoms.keys()]).toEqual([0, 1, 2, 3, 4, 5])
    expect([...serializer.deserialize(result.sourceKet).bonds.keys()]).toEqual([0, 1, 2, 3])
    expect(graph(serializer.deserialize(result.ket))).toEqual(graph(struct, [6, 7, 8], [4, 5]))
    rejected(capture(struct, { atoms: [3, 4, 5], bonds: [2, 3] }), 'stale-selection', 2)
    rejected(capture(struct, { atoms: [0, 7, 8], bonds: [4, 5] }), 'multiple-selection', 2)
  })
})
describe('F-049 complete molecule on a mixed sheet', () => {
  for (const kind of ['radical', 'query', 'SUP', 'mapped'] as const) {
    it('validates only the chosen component with a separate ' + kind, () => {
      const struct = twoMolecules()
      const atom = struct.atoms.get(8)!
      if (kind === 'radical') atom.radical = 2
      if (kind === 'query') atom.label = 'A'
      if (kind === 'SUP') addGroup(struct, 'SUP', ethanolAtoms)
      if (kind === 'mapped') atom.aam = 3
      const get = (atoms: number[], bonds: number[]) => getIsotopeTarget({
        struct: () => struct, selection: () => ({ atoms, bonds }),
      } as unknown as Pick<Ketcher['editor'], 'struct' | 'selection'>, origin(), 'selected-molecule')
      expect(serializer.deserialize(ready(get(ringAtoms, ringBonds)).ket).atoms.size).toBe(6)
      if (kind === 'radical') {
        const picked = ready(get(ethanolAtoms, ethanolBonds))
        expect([...serializer.deserialize(picked.ket).atoms.values()].map(item => item.radical || 0)).toEqual([0, 0, 2])
        rejected(capture(struct, { atoms: ethanolAtoms, bonds: ethanolBonds }), 'unsupported-composition')
      } else rejected(get(ethanolAtoms, ethanolBonds), 'unsupported-composition')
      rejected(get(ringAtoms.slice(1), []), 'partial-selection')
      rejected(get([...ringAtoms, 6], ringBonds), 'multiple-selection')
    })
  }
})


describe('F-055 explicit graphs behind condensed labels', () => {
  function read(struct: Struct, selected = false) {
    return getIsotopeTarget({
      struct: () => struct, selection: () => selected ? { atoms: [0, 1, 2], bonds: [0, 1] } : null,
    } as unknown as Pick<Ketcher['editor'], 'struct' | 'selection'>, origin(), 'selected-molecule')
  }

  it('removes only the known presentation wrapper in the working copy', () => {
    const struct = fromMolecules(chain(['C', 'C', 'C']))
    const group = addGroup(struct, 'SUP', [1, 2])
    group.data.name = 'Et'
    for (const selected of [false, true]) {
      const result = ready(read(struct, selected))
      expect(result.ket).not.toContain('"SUP"')
      expect(result.sourceKet).toContain('"SUP"')
      expect(serializer.deserialize(result.ket).atoms.size).toBe(3)
      expect(struct.sgroups.size).toBe(1)
    }
    rejected(capture(struct), 'unsupported-composition')
  })

  it('never counts unknown, mislabeled or incomplete groups by name', () => {
    const struct = fromMolecules(chain(['C', 'C', 'O']))
    const group = addGroup(struct, 'SUP', [1, 2])
    for (const name of ['R', 'Et', 'Me', 'Ph']) {
      group.data.name = name
      rejected(read(struct), 'unsupported-composition')
      rejected(read(struct, true), 'unsupported-composition')
    }
    group.data.name = 'Et'
    struct.atoms.get(2)!.label = 'C'
    struct.bonds.set(1, new Bond({ begin: 1, end: 2, type: 2 }))
    rejected(read(struct), 'unsupported-composition')
  })
})

describe('getIsotopeTarget: rejection before extraction', () => {
  it.each<Selection>([
    { atoms: [999] }, { bonds: [999] }, { atoms: [...ringAtoms, 999], bonds: ringBonds },
    { atoms: [-1] }, { atoms: [0.5] }, { bonds: [NaN] }, { atoms: [Infinity] }, { bonds: [Number.MAX_SAFE_INTEGER + 1] },
  ])('rejects stale or malformed IDs: %j', (selection) => {
    rejected(capture(twoMolecules(), selection), 'stale-selection')
  })

  it('rejects a non-array raw selection value without throwing', () => {
    rejected(capture(twoMolecules(), { atoms: '0' } as unknown as Selection), 'stale-selection')
  })

  it.each(['texts', 'simpleObjects', 'images', 'unverifiedObjects'])('rejects non-atom selection in %s even with a complete molecule', (key) => {
    rejected(capture(twoMolecules(), { atoms: ringAtoms, bonds: ringBonds, [key]: [0] }), 'unsupported-selection', 2)
  })

  it.each(['enhancedFlags', 'frags'])('accepts verified native %s metadata without expanding atoms or bonds', (key) => {
    const struct = twoMolecules()
    const fragment = struct.atoms.get(0)!.fragment
    const selection = { atoms: ringAtoms, bonds: ringBonds, [key]: [fragment] }
    expect(capture(struct, selection).status).toBe('ready')
    rejected(capture(struct, { ...selection, bonds: ringBonds.slice(1) }), 'partial-selection')
    rejected(capture(struct, { ...selection, atoms: [0] }), 'unsupported-selection')
    rejected(capture(struct, { ...selection, [key]: [999] }), 'stale-selection')
    rejected(capture(struct, { ...selection, [key]: [struct.atoms.get(6)!.fragment] }), 'unsupported-selection')
    rejected(capture(struct, { [key]: [fragment] }), 'unsupported-selection')
    rejected(capture(struct, { ...all(struct), [key]: [...struct.frags.keys()] }), 'multiple-selection')
  })

  it.each(['sgroups', 'sgroupData'])('validates %s membership without silently adding grouped atoms', (key) => {
    const struct = twoMolecules()
    const group = addGroup(struct, 'DAT', [7, 8])
    const selected = { atoms: ethanolAtoms, bonds: ethanolBonds, [key]: [group.id] }
    const result = ready(capture(struct, selected))
    expect(serializer.deserialize(result.ket).sgroups.size).toBe(1)
    rejected(capture(struct, { ...selected, [key]: [999] }), 'stale-selection')
    rejected(capture(struct, { atoms: ringAtoms, bonds: ringBonds, [key]: [group.id] }), 'unsupported-selection')
  })

  it.each(['Q', 'R', 'Ab', 'X'])('does not hide an unselected query or pseudoatom %s', (label) => {
    const struct = twoMolecules()
    struct.atoms.set(8, new Atom({ label, pp: new Vec2(25, 0) }))
    rejected(capture(struct, { atoms: ringAtoms, bonds: ringBonds }), 'unsupported-composition')
  })

  it.each<[string, (struct: Struct) => void, string]>([
    ['query atom', (struct) => { struct.atoms.set(8, new Atom({ label: 'A', pp: new Vec2(25, 0) })) }, 'query-features'],
    ['query bond', (struct) => { struct.bonds.set(6, new Bond({ begin: 6, end: 7, type: Bond.PATTERN.TYPE.ANY })) }, 'query-features'],
    ['reaction flag', (struct) => { struct.isReaction = true }, 'reaction'],
    ['reaction arrow', (struct) => { struct.rxnArrows.add(new RxnArrow({ mode: RxnArrowMode.OpenAngle, pos: [new Vec2(20, 0), new Vec2(22, 0)] })) }, 'reaction'],
    ['reaction plus', (struct) => { struct.rxnPluses.add(new RxnPlus({ pp: new Vec2(20, 0) })) }, 'reaction'],
    ['mapped spectator atom', (struct) => { struct.atoms.set(8, new Atom({ label: 'O', aam: 3, pp: new Vec2(25, 0) })) }, 'reaction'],
    ['reacting spectator bond', (struct) => { struct.bonds.set(6, new Bond({ begin: 6, end: 7, type: 1, reactingCenterStatus: 1 })) }, 'reaction'],
    ['SUP spectator group', (struct) => { addGroup(struct, 'SUP', ethanolAtoms) }, 'variable-composition'],
    ['SRU spectator group', (struct) => { addGroup(struct, 'SRU', ethanolAtoms) }, 'variable-composition'],
  ])('rejects whole-canvas %s even when the selected benzene is clean', (_name, change, detail) => {
    const struct = twoMolecules()
    change(struct)
    for (const selection of [null, { atoms: ringAtoms, bonds: ringBonds }]) {
      const result = capture(struct, selection)
      rejected(result, 'unsupported-composition')
      expect(result).toHaveProperty('detail', detail)
    }
  })

  it.each(['DAT', 'GEN'])('rejects a cross-component %s group rather than silently dropping it', (type) => {
    const struct = twoMolecules()
    addGroup(struct, type, [0, 6])
    for (const selection of [null, { atoms: ringAtoms, bonds: ringBonds }]) {
      const result = capture(struct, selection)
      rejected(result, 'unsupported-composition', 2)
      expect(result).toHaveProperty('detail', expect.stringContaining('spans components'))
    }
  })

  it.each(['missing endpoint', 'self bond'])('rejects an invalid graph: %s', (kind) => {
    const struct = twoMolecules()
    struct.bonds.add(new Bond({ begin: 0, end: kind === 'self bond' ? 0 : 999, type: 1 }))
    const result = capture(struct, { atoms: ethanolAtoms, bonds: ethanolBonds })
    rejected(result, 'invalid-structure')
    expect(result).toHaveProperty('detail', 'Invalid bond endpoints')
  })
})

describe('getIsotopeTarget: lossless snapshots', () => {
  it('retains fixed carbon-13, explicit D, charge and wedge direction on extraction', () => {
    const molecule = chain(['C', 'N', 'D'], 10)
    molecule.atoms[0].isotope = 13
    molecule.atoms[1].charge = 1
    molecule.bonds[0].stereo = Bond.PATTERN.STEREO.UP
    const struct = fromMolecules(chain(['O']), molecule)
    const result = ready(capture(struct, { atoms: [1, 2, 3], bonds: [0, 1] }))
    const decoded = serializer.deserialize(result.ket)
    expect(graph(decoded)).toEqual(graph(struct, [1, 2, 3], [0, 1]))
    expect(decoded.atoms.get(0)).toMatchObject({ label: 'C', isotope: 13 })
    expect(decoded.atoms.get(1)).toMatchObject({ label: 'N', charge: 1 })
    expect(decoded.atoms.get(2)).toMatchObject({ label: 'D' })
    expect(decoded.bonds.get(0)).toMatchObject({ begin: 0, end: 1, stereo: Bond.PATTERN.STEREO.UP })
    expect(graph(serializer.deserialize(result.sourceKet))).toEqual(graph(struct))
  })

  it.each([
    [Bond.PATTERN.TYPE.SINGLE, Bond.PATTERN.STEREO.UP],
    [Bond.PATTERN.TYPE.SINGLE, Bond.PATTERN.STEREO.DOWN],
    [Bond.PATTERN.TYPE.SINGLE, Bond.PATTERN.STEREO.EITHER],
    [Bond.PATTERN.TYPE.DOUBLE, Bond.PATTERN.STEREO.CIS_TRANS],
    [Bond.PATTERN.TYPE.TRIPLE, Bond.PATTERN.STEREO.NONE],
    [Bond.PATTERN.TYPE.AROMATIC, Bond.PATTERN.STEREO.NONE],
  ])('preserves original bond type %s and stereo %s', (type, stereo) => {
    const struct = new Struct()
    struct.atoms.add(new Atom({ label: 'O', pp: new Vec2(-5, 0) }))
    struct.atoms.add(new Atom({ label: 'C', pp: new Vec2(0, 0) }))
    struct.atoms.add(new Atom({ label: 'C', pp: new Vec2(1, 0) }))
    struct.bonds.add(new Bond({ begin: 2, end: 1, type, stereo }))
    struct.initHalfBonds()
    struct.initNeighbors()
    struct.markFragments()
    const result = ready(capture(struct, { atoms: [1, 2], bonds: [0] }))
    const decoded = serializer.deserialize(result.ket)
    expect(decoded.bonds.get(0)).toMatchObject({ begin: 1, end: 0, type, stereo })
    expect(graph(decoded)).toEqual(graph(struct, [1, 2], [0]))
  })

  it.each(['DAT', 'GEN'])('retains a contained %s group and its original atom membership', (type) => {
    const struct = twoMolecules()
    const group = addGroup(struct, type, [7, 8])
    if (type === 'DAT') {
      group.data.fieldName = 'sample'
      group.data.fieldValue = 'isotope annotation'
      group.data.attached = true
    }
    const result = ready(capture(struct, { atoms: ethanolAtoms, bonds: ethanolBonds }))
    const subset = serializer.deserialize(result.ket)
    expect(subset.sgroups.size).toBe(1)
    const retained = [...subset.sgroups.values()][0]
    expect(retained).toMatchObject({ type, atoms: [1, 2] })
    if (type === 'DAT') expect(retained.data).toMatchObject({ fieldName: 'sample', fieldValue: 'isotope annotation', attached: true })
    expect(graph(subset)).toEqual(graph(struct, ethanolAtoms, ethanolBonds))
    expect([...serializer.deserialize(result.sourceKet).sgroups.values()][0]).toMatchObject({ type, atoms: [7, 8] })
    const clean = ready(capture(struct, { atoms: ringAtoms, bonds: ringBonds }))
    expect(serializer.deserialize(clean.ket).sgroups.size).toBe(0)
  })

  it.each(['document', 'selection', 'partial', 'unsupported'] as const)('does not mutate the original structure, selection or origin on %s capture', (mode) => {
    const struct = mode === 'document' ? fromMolecules(benzene) : twoMolecules()
    if (mode === 'unsupported') addGroup(struct, 'SUP', ethanolAtoms)
    const selection = mode === 'document' ? null : { atoms: [...ethanolAtoms], bonds: mode === 'partial' ? [6] : [...ethanolBonds], texts: [] }
    const sourceOrigin = origin()
    const before = structuredClone({ struct, selection, sourceOrigin })
    const result = capture(struct, selection, sourceOrigin)
    expect(result.status).toBe(mode === 'partial' ? 'partial-selection' : mode === 'unsupported' ? 'unsupported-composition' : 'ready')
    expect(structuredClone({ struct, selection, sourceOrigin })).toEqual(before)
  })

  it('detaches all captured arrays and origin from later editor/caller changes', () => {
    const struct = twoMolecules()
    const selection = { atoms: [...ethanolAtoms], bonds: [...ethanolBonds], texts: [] as number[] }
    const sourceOrigin = { ...origin() }
    const result = ready(capture(struct, selection, sourceOrigin))
    const before = structuredClone(result)
    expect(result.atomIds).not.toBe(selection.atoms)
    expect(result.bondIds).not.toBe(selection.bonds)
    expect(result.selection.atoms).not.toBe(selection.atoms)
    expect(result.selection.bonds).not.toBe(selection.bonds)
    expect(result.selection.texts).not.toBe(selection.texts)
    expect(result.atomIds).not.toBe(result.selection.atoms)
    expect(result.bondIds).not.toBe(result.selection.bonds)
    selection.atoms.splice(0, selection.atoms.length, 0)
    selection.bonds.push(0)
    selection.texts.push(1)
    sourceOrigin.tabId = 'tab-B'
    sourceOrigin.documentId = 'document-B'
    sourceOrigin.revision++
    sourceOrigin.selectionRevision++
    struct.atoms.delete(8)
    expect(result).toEqual(before)
  })

  it('also detaches the selection arrays of rejected captures', () => {
    const selection = { atoms: [0], bonds: [] as number[], texts: [] as number[] }
    const result = capture(twoMolecules(), selection)
    rejected(result, 'partial-selection', 2)
    const before = structuredClone(result)
    selection.atoms.push(6)
    selection.bonds.push(0)
    selection.texts.push(1)
    expect(result).toEqual(before)
  })

  it('captures each editor getter once and never requests a normalized selection or selected struct', () => {
    const struct = twoMolecules()
    const selection = { atoms: [...ethanolAtoms], bonds: [...ethanolBonds] }
    const editor = {
      struct: vi.fn().mockReturnValueOnce(struct).mockImplementation(() => { throw new Error('struct re-read') }),
      selection: vi.fn().mockReturnValueOnce(selection).mockImplementation(() => { throw new Error('selection re-read') }),
    }
    const result = ready(getIsotopeTarget(editor as unknown as Pick<Ketcher['editor'], 'struct' | 'selection'>, origin()))
    expect(result).toMatchObject({ atomIds: ethanolAtoms, bondIds: ethanolBonds, scope: 'selection' })
    expect(editor.struct).toHaveBeenCalledExactlyOnceWith()
    expect(editor.selection).toHaveBeenCalledExactlyOnceWith()
  })
})
