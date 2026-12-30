import {
  atomForNewBond, fromAtomsAttrs, fromBondAddition, fromBondsAttrs, fromTemplateOnAtom,
  fromTemplateOnBondAction, fromMultipleMove, fromRotate, fromArrowAddition,
  MolSerializer, Vec2, type Ketcher,
} from 'ketcher-core'
import { builtInTemplates } from '../../../../shared/templates'
import { editorService } from './editorService'
import fragments from './hotkeyFragments.json'

type Editor = Ketcher['editor']
export type Hotspot = { kind: 'atom' | 'bond'; id: number }
const templateNames: Record<string, string> = {
  benzene: '218-benzene', phenyl: '218-benzene', diene: '225-cyclopentadiene',
  chair: '220-chair', chairFlip: '221-chair1', ring3: '227-ring3', ring4: '228-ring4',
  ring5: '229-ring5', ring6: '231-ring6', ring7: '232-ring7', ring8: '233-ring8',
}

function templateFor(action: string) {
  const mol = Object.hasOwn(fragments, action) ? fragments[action as keyof typeof fragments]
    : builtInTemplates.find(item => item.id === 'official-' + templateNames[action])?.content
  if (!mol) throw new Error('Missing structure template')
  const molecule = new MolSerializer().deserialize(mol)
  molecule.rescale()
  const center = new Vec2()
  molecule.atoms.forEach(atom => center.add_(atom.pp))
  const axis = center.scaled(1 / molecule.atoms.size).sub(molecule.atoms.get(0)!.pp)
  return { aid: 0, bid: 0, molecule, angle0: Math.atan2(axis.y, axis.x) }
}

function selectConnected(editor: Editor, target: Hotspot) {
  const struct = editor.struct()
  const atoms = new Set<number>([target.kind === 'atom' ? target.id : struct.bonds.get(target.id)!.begin])
  const bonds = new Set<number>()
  for (const id of atoms) {
    struct.bonds.forEach((bond, bid) => {
      if (bond.begin !== id && bond.end !== id) return
      atoms.add(bond.begin)
      atoms.add(bond.end)
      bonds.add(bid)
    })
  }
  editor.selection({ atoms: [...atoms], bonds: [...bonds] })
}

const bondTypes: Record<string, [number, number]> = {
  single: [1, 0], double: [2, 0], triple: [3, 0], up: [1, 1], down: [1, 6], either: [1, 4],
}

// All graph edits use upstream actions so a fragment or ring takes one undo step.
export function applyHotspot(target: Hotspot, action: string): Hotspot | null {
  const editor = editorService.get()!.editor
  const ctab = editor.render.ctab
  const { id, kind } = target
  if (action === 'molecule') {
    selectConnected(editor, target)
    return null
  }
  if (action === 'grab') {
    editor.selection(kind === 'atom' ? { atoms: [id] } : { bonds: [id] })
    return null
  }
  if (kind === 'bond') {
    if (Object.hasOwn(bondTypes, action)) {
      const [type, stereo] = bondTypes[action]
      editor.update(fromBondsAttrs(ctab, [id], { type, stereo }, false))
    } else {
      const template = templateFor(action)
      const [change] = fromTemplateOnBondAction(ctab, template, id, editor.event, action === 'chairFlip', true)
      editor.update(change)
    }
    return target
  }
  const atom = editor.struct().atoms.get(id)!
  const valence = [...editor.struct().bonds.values()].reduce((sum, bond) =>
    bond.begin === id || bond.end === id ? sum + (bond.type === 4 ? 1.5 : Math.min(bond.type, 3)) : sum, 0)
  if (action === 'carbonyl' && (valence === 1 || valence >= 3)) action = 'Ac'
  if (['extend', 'vertical', 'double', 'triple', 'up', 'down', 'carbonyl'].includes(action)) {
    const [type, stereo] = bondTypes[action === 'carbonyl' ? 'double' : action] ?? bondTypes.single
    const point = action === 'vertical' ? atom.pp.add(new Vec2(0, -1)) : atomForNewBond(ctab, id, { type }).pos
    const [change, , end] = fromBondAddition(ctab, { type, stereo }, id, { label: action === 'carbonyl' ? 'O' : 'C' }, undefined, point)
    editor.update(change)
    return action === 'carbonyl' ? target : { kind: 'atom', id: end }
  }
  if (Object.hasOwn(templateNames, action) || Object.hasOwn(fragments, action)) {
    const template = templateFor(action)
    // A terminal carbon becomes the ring attachment atom. Retain an internal
    // carbon and attach through an extra bond if sharing it would overfill it.
    const extraBond = (action === 'benzene' && valence >= 2)
      || (action.startsWith('ring') && valence > 2)
      || (action === 'Ac' && valence >= 2)
      || (action === 'branch' && valence > 2) || (action === 'tert' && valence > 1)
    const [change, inserted] = fromTemplateOnAtom(ctab, template, id, null, extraBond)
    editor.update(change)
    return { kind: 'atom', id: inserted.atoms.at(-1) ?? id }
  }
  const label = action === 'D' ? 'H' : action
  editor.update(fromAtomsAttrs(ctab, [id], { label, isotope: action === 'D' ? 2 : 0 }, false))
  return target
}

export function transformByArrow(event: KeyboardEvent) {
  if (event.metaKey || Number(event.shiftKey) + Number(event.altKey) + Number(event.ctrlKey) !== 1) return false
  const selected = editorService.selection()
  if (!selected.atoms?.length || Object.keys(selected).some(key => !['atoms','bonds','frags','enhancedFlags'].includes(key) && selected[key as keyof typeof selected]?.length)) return false
  const editor = editorService.get()!.editor
  const ctab = editor.render.ctab
  const points = selected.atoms.map(id => editor.struct().atoms.get(id)!.pp)
  const xs = points.map(p => p.x)
  const ys = points.map(p => p.y)
  const center = new Vec2((Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2)
  const x = Number(event.code === 'ArrowRight') - Number(event.code === 'ArrowLeft')
  const y = Number(event.code === 'ArrowDown') - Number(event.code === 'ArrowUp')
  const direction = new Vec2(x, y)
  const pixelsPerUnit = editor.render.options.microModeScale * editor.render.options.zoom
  if (event.shiftKey) editor.update(fromMultipleMove(ctab, selected, direction.scaled(10 / pixelsPerUnit)))
  else if (event.altKey) editor.update(fromRotate(ctab, selected, center, (x + y) * Math.PI / 12))
  else {
    const distance = (x ? Math.max(...xs) - Math.min(...xs) : Math.max(...ys) - Math.min(...ys)) / 2
    editor.update(fromArrowAddition(ctab, [center.add(direction.scaled(distance + 1)), center.add(direction.scaled(distance + 3))], 'open-angle'))
  }
  return true
}

export function hotspotPosition(id: number) {
  const editor = editorService.get()!.editor
  const atom = editor.struct().atoms.get(id)
  if (!atom) return null
  const { render } = editor
  const box = render.clientArea.getBoundingClientRect()
  const x = box.left + (atom.pp.x * render.options.microModeScale - render.viewBox.minX) * render.options.zoom
  const y = box.top + (atom.pp.y * render.options.microModeScale - render.viewBox.minY) * render.options.zoom
  if (x < box.left || x >= box.right || y < box.top || y >= box.bottom) return null
  return { x, y }
}

export function adjacentAtom(id: number, code: string): number {
  const struct = editorService.get()!.editor.struct()
  const current = id
  const origin = struct.atoms.get(current)?.pp
  if (!origin) return id
  const dx = Number(code === 'ArrowRight') - Number(code === 'ArrowLeft')
  const dy = Number(code === 'ArrowDown') - Number(code === 'ArrowUp')
  let best = 0
  let chosen = current
  for (const bond of struct.bonds.values()) {
    if (bond.begin !== current && bond.end !== current) continue
    const id = bond.begin === current ? bond.end : bond.begin
    const delta = struct.atoms.get(id)!.pp.sub(origin)
    const score = (delta.x * dx + delta.y * dy) / Math.hypot(delta.x, delta.y)
    if (score > best) { best = score; chosen = id }
  }
  return chosen
}

export function focusSelectedAtom() {
  const id = editorService.selection().atoms?.[0]
  if (id !== undefined) editorService.get()!.editor.selection(null)
  return id
}
