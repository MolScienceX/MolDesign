import { CoordinateTransformation, FormatterFactory, KetSerializer, Struct, Vec2, fromPaste, identifyStructFormat, type Ketcher } from 'ketcher-core'
import type { ColorOverrideMap, EntityRef, HighlightData } from './editorAdapter'
import type { BracketObject } from '../services/document/graphics'
import { getSelectedBrackets } from '../services/canvas/bracketSelection'
import { normalizedSelection } from './editorSelection'
import { retainParagraphFormats } from './paragraphLayout'
import { bondIdMapByEndpoints, bracketsWithinSelection, coordinateIdMap, mapClipboardHighlights, mapClipboardOverrides, translateBrackets, type ClipboardIdMaps } from '../services/document/documentClipboard'

export interface EditorDocumentAccess {
  getColorOverrides(): ColorOverrideMap
  getHighlights(): HighlightData[]
  getBrackets(): BracketObject[]
  getPlates?(): import('../services/document/graphics').PlateObject[]
  getEquipment?(): import('../services/document/graphics').EquipmentObject[]
  getActiveTabId?(): string | null
  getTabEpoch?(): number
  getDocumentRevision?(): number
  beginTransientPreview?(): void
  endTransientPreview?(): void
  setColorOverrides(overrides: ColorOverrideMap): void
  addBracket(bracket: BracketObject): void
}

interface ClipboardHost {
  get(): Ketcher | null
  selection(): EntityRef
  hasSelection(): boolean
  getKet(): Promise<string>
  getHighlights(): HighlightData[]
  setHighlights(value: HighlightData[]): void
}

export type ClipboardScope = 'selection-or-document' | 'document'

interface InternalClipboard {
  bracketsOnly: boolean
  ket: string
  overrides: ColorOverrideMap
  highlights: HighlightData[]
  brackets: BracketObject[]
  atomIds: number[]
  bondIds: number[]
  points: Array<{ id: number; x: number; y: number }>
  bonds: Array<{ id: number; begin: number; end: number }>
  center: { x: number; y: number }
}

let clipboard: InternalClipboard | null = null
let internalFingerprint: string | null = null
let lastInternalCopyAt = 0
let lastCanvasPoint: { x: number; y: number } | null = null
let pasteQueue: Promise<unknown> = Promise.resolve()

function requireKetcher(host: ClipboardHost): Ketcher {
  const ketcher = host.get()
  if (!ketcher) throw new Error('编辑器尚未初始化完成，请稍后重试。')
  return ketcher
}

// upstream-assumption: A-01, A-13
export function selectionSubset(ketcher: Ketcher, selection: EntityRef): { ket: string; maps: ClipboardIdMaps; struct: import('ketcher-core').Struct } {
  const maps: ClipboardIdMaps = { atoms: new Map(), bonds: new Map() }
  const editor = ketcher.editor as unknown as { structSelected: (selection: EntityRef, atoms: Map<number, number>, bonds: Map<number, number>) => import('ketcher-core').Struct }
  const struct = editor.structSelected(normalizedSelection(selection), maps.atoms, maps.bonds)
  return { ket: retainParagraphFormats(new KetSerializer().serialize(struct), [...struct.texts.values()]), maps, struct }
}

export function setLastCanvasPoint(x: number, y: number): void {
  lastCanvasPoint = { x, y }
}

export function clearInternalClipboard(): void {
  lastInternalCopyAt = 0
  internalFingerprint = null
}

export function setInternalClipboardFingerprint(fingerprint: string | null): void {
  internalFingerprint = fingerprint
}

export function hasInternalClipboard(currentFingerprint?: string | null): boolean {
  return clipboard !== null && lastInternalCopyAt > 0 &&
    (currentFingerprint === undefined || (internalFingerprint !== null && internalFingerprint === currentFingerprint))
}

/** The same selection policy feeds the internal clipboard, Office and its embedded document. */
export function clipboardTarget(host: ClipboardHost, brackets: BracketObject[], scope: ClipboardScope) {
  const selectedIds = new Set(scope === 'document' ? [] : getSelectedBrackets())
  const explicitBrackets = brackets.filter(({ id }) => selectedIds.has(id))
  const engineSelection = scope !== 'document' && host.hasSelection()
  const bracketsOnly = !engineSelection && explicitBrackets.length > 0
  if (bracketsOnly) return { selection: {}, brackets: explicitBrackets, bracketsOnly }
  if (!engineSelection) return { selection: null, brackets, bracketsOnly }

  const selection = host.selection()
  if (brackets.length === 0) return { selection, brackets, bracketsOnly }
  const struct = requireKetcher(host).editor.struct()
  const atomIds = selection.atoms ?? []
  if (atomIds.length > 0 && atomIds.length === struct.atoms.size) return { selection, brackets, bracketsOnly }
  const points = atomIds.flatMap((id) => {
    const atom = struct.atoms.get(id)
    return atom ? [atom.pp] : []
  })
  const nearby = new Set(bracketsWithinSelection(brackets, points))
  return { selection, brackets: brackets.filter((bracket) => selectedIds.has(bracket.id) || nearby.has(bracket)), bracketsOnly }
}

export async function copyInternal(host: ClipboardHost, documentAccess: EditorDocumentAccess, checkTarget: () => void, scope: ClipboardScope = 'selection-or-document'): Promise<void> {
  const ketcher = requireKetcher(host)
  const target = clipboardTarget(host, documentAccess.getBrackets(), scope)
  const struct = ketcher.editor.struct()
  const selection: EntityRef = target.selection ?? { atoms: [...struct.atoms.keys()], bonds: [...struct.bonds.keys()] }
  const atomIds = selection.atoms ?? []
  const bondIds = selection.bonds ?? []
  const points = atomIds.flatMap((id) => {
    const point = struct.atoms.get(id)?.pp
    return point ? [{ id, x: point.x, y: point.y }] : []
  })
  const center = points.length > 0 ? { x: points.reduce((sum, point) => sum + point.x, 0) / points.length, y: points.reduce((sum, point) => sum + point.y, 0) / points.length } : { x: 0, y: 0 }
  const selectedAtoms = new Set(atomIds)
  const selectedBonds = new Set(bondIds)
  const ket = target.bracketsOnly ? new KetSerializer().serialize(new Struct())
    : target.selection ? selectionSubset(ketcher, selection).ket : await host.getKet()
  checkTarget()
  const next: InternalClipboard = {
    ket,
    bracketsOnly: target.bracketsOnly,
    overrides: documentAccess.getColorOverrides(),
    highlights: target.selection ? host.getHighlights().filter((highlight) => highlight.atoms?.some((id) => selectedAtoms.has(id)) || highlight.bonds?.some((id) => selectedBonds.has(id))) : host.getHighlights(),
    brackets: target.brackets,
    atomIds, bondIds, points,
    bonds: bondIds.flatMap((id) => {
      const bond = struct.bonds.get(id)
      return bond ? [{ id, begin: bond.begin, end: bond.end }] : []
    }),
    center,
  }
  internalFingerprint = null
  clipboard = next
  lastInternalCopyAt = Date.now()
}

// Keep Ketcher's small-molecule fragment preparation separate from the synchronous canvas write.
async function prepareFragment(ketcher: Ketcher, source: string) {
  const options = ketcher.editor.options()
  const formatter = new FormatterFactory(ketcher.structService).create(identifyStructFormat(source), {
    'dearomatize-on-load': options['dearomatize-on-load'],
    ignoreChiralFlag: options.ignoreChiralFlag,
  })
  const struct = await formatter.getStructureFromStringAsync(source)
  struct.initHalfBonds()
  struct.initNeighbors()
  struct.setImplicitHydrogen()
  struct.setStereoLabelsToAtoms()
  struct.markFragments()
  struct.rescale()
  return struct
}

/** Insert into the current viewport as a single undoable action; importing a whole
 * canvas here would recenter the old drawing and replace its atom and bond IDs. */
function insertFragment(ketcher: Ketcher, fragment: Struct, target: Vec2 | null) {
  if (fragment.isBlank()) return { atoms: [], bonds: [] }
  const editor = ketcher.editor
  const { min: topLeft, max: bottomRight } = fragment.getCoordBoundingBox()
  let corner = topLeft
  if (target) {
    const atoms = [...fragment.atoms.values()]
    const center = atoms.length
      ? atoms.reduce((sum, atom) => sum.add(atom.pp), new Vec2(0, 0)).scaled(1 / atoms.length)
      : topLeft.add(bottomRight).scaled(0.5)
    corner = topLeft.add(target.sub(center))
  }
  const [action, , inserted] = fromPaste(editor.render.ctab, fragment, corner, 0, false, true)
  editor.update(action)
  editor.selection(inserted)
  return inserted
}

async function pasteInternalNow(host: ClipboardHost, documentAccess: EditorDocumentAccess, current: () => boolean): Promise<boolean> {
  if (!current()) return false
  if (!clipboard || lastInternalCopyAt <= 0) throw new Error('剪贴板中没有可粘贴的结构。')
  const source = clipboard
  const ketcher = requireKetcher(host)
  const editor = ketcher.editor
  const clickPoint = lastCanvasPoint
  if (source.bracketsOnly) {
    const bounds = source.brackets
    const x = (Math.min(...bounds.map((b) => Math.min(b.x1, b.x2))) + Math.max(...bounds.map((b) => Math.max(b.x1, b.x2)))) / 2
    const y = (Math.min(...bounds.map((b) => Math.min(b.y1, b.y2))) + Math.max(...bounds.map((b) => Math.max(b.y1, b.y2)))) / 2
    const point = clickPoint && CoordinateTransformation.pageToModel({ clientX: clickPoint.x, clientY: clickPoint.y }, editor.render)
    const copies = translateBrackets(bounds, point ? point.x - x : 0, point ? point.y - y : 0)
    copies.forEach((bracket) => documentAccess.addBracket({ ...bracket, id: crypto.randomUUID() }))
    return true
  }
  const fragment = await prepareFragment(ketcher, source.ket)
  if (!current()) return false
  const target = clickPoint && CoordinateTransformation.pageToModel({ clientX: clickPoint.x, clientY: clickPoint.y }, editor.render)
  const { atoms: addedAtoms, bonds: addedBonds } = insertFragment(ketcher, fragment, target)
  const dx = target ? target.x - source.center.x : 0
  const dy = target ? target.y - source.center.y : 0
  const maps = {
    atoms: coordinateIdMap(source.points.map((point) => ({ ...point, x: point.x + dx, y: point.y + dy })), addedAtoms.flatMap((id) => {
      const point = editor.struct().atoms.get(id)?.pp
      return point ? [{ id, x: point.x, y: point.y }] : []
    })),
    bonds: new Map<number, number>(),
  }
  maps.bonds = bondIdMapByEndpoints(source.bonds, addedBonds.flatMap((id) => {
    const bond = editor.struct().bonds.get(id)
    return bond ? [{ id, begin: bond.begin, end: bond.end }] : []
  }), maps.atoms)
  const overrides = documentAccess.getColorOverrides()
  const mapped = mapClipboardOverrides(source.overrides, maps)
  if (Object.keys(mapped.atomLabels ?? {}).length > 0 || Object.keys(mapped.atoms).length > 0 || Object.keys(mapped.bonds).length > 0 || Object.keys(mapped.bondWidths ?? {}).length > 0) {
    documentAccess.setColorOverrides({ ...overrides, ...(mapped.atomLabels && { atomLabels: { ...overrides.atomLabels, ...mapped.atomLabels } }), atoms: { ...overrides.atoms, ...mapped.atoms }, bonds: { ...overrides.bonds, ...mapped.bonds }, bondWidths: { ...overrides.bondWidths, ...mapped.bondWidths } })
  }
  host.setHighlights([...host.getHighlights(), ...mapClipboardHighlights(source.highlights, maps)])
  const brackets = translateBrackets(source.brackets, dx, dy)
  brackets.forEach((bracket) => documentAccess.addBracket({ ...bracket, id: crypto.randomUUID() }))
  return true
}

export async function pasteKet(ketcher: Ketcher, sourceKet: string, current: () => boolean): Promise<boolean> {
  const editor = ketcher.editor
  const clickPoint = lastCanvasPoint
  const fragment = await prepareFragment(ketcher, sourceKet)
  if (!current()) return false
  const target = clickPoint && CoordinateTransformation.pageToModel({ clientX: clickPoint.x, clientY: clickPoint.y }, editor.render)
  insertFragment(ketcher, fragment, target)
  return true
}

export function pasteInternal(host: ClipboardHost, documentAccess: EditorDocumentAccess, current: () => boolean): Promise<boolean> {
  const result = pasteQueue.then(() => pasteInternalNow(host, documentAccess, current))
  pasteQueue = result.then(() => undefined, () => undefined)
  return result
}
