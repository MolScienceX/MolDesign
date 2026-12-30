import { DocumentHistory } from './documentHistory'
import { LEGACY_DOCUMENT_STYLE, builtInDocumentStyle, pickDocumentStyle, type DocumentStyle } from '../../../../../shared/preferences'
import { getPlatform } from '../../platform'
import type { AtomLabelStyle, ColorOverrideMap, EntityRef, HighlightData } from '../../ketcher/editorAdapter'
import { clonePlate, type BracketObject, type EquipmentObject, type PlateObject } from './graphics'
import { editorService } from '../../ketcher/editorService'
import { cloneBrackets, documentStore, emit, markDirty, withSuppressedChanges } from './documentStore'
import type { MoldPluginData } from './mold/pluginData'
import type { AlignedPresentation } from './presentationIds'

const startupDocumentStyle = documentStore.documentStyle

export function emptyColorOverrides(): ColorOverrideMap {
  return { mol: 'mol0', atoms: {}, bonds: {}, bondWidths: {} }
}

export function cloneColorOverrides(overrides: ColorOverrideMap): ColorOverrideMap {
  return {
    mol: overrides.mol,
    ...(overrides.atomLabels && {
      atomLabels: Object.fromEntries(Object.entries(overrides.atomLabels).map(([id, style]) => [id, {
        ...style,
        ...(style.lonePairOffset && { lonePairOffset: { ...style.lonePairOffset } }),
        ...(style.radicalOffset && { radicalOffset: { ...style.radicalOffset } }),
        ...(style.chargeOffset && { chargeOffset: { ...style.chargeOffset } }),
        ...(style.runs && { runs: style.runs.map((run) => ({ ...run })) }),
      }])),
    }),
    atoms: { ...overrides.atoms },
    bonds: { ...overrides.bonds },
    bondWidths: { ...overrides.bondWidths },
  }
}

export function toggleBondWidths(overrides: ColorOverrideMap, selected: number[], width = 3.2): ColorOverrideMap {
  const next = cloneColorOverrides(overrides)
  const bondWidths = { ...next.bondWidths }
  const remove = selected.every((id) => bondWidths[id] !== undefined)
  for (const id of selected) {
    if (remove) delete bondWidths[id]
    else bondWidths[id] = width
  }
  return { ...next, bondWidths }
}

export async function defaultDocumentStyle(): Promise<DocumentStyle> {
  let userDefault: DocumentStyle | undefined
  try {
    userDefault = (await getPlatform().store.getStylePresets()).find((preset) => preset.id === 'default')?.style
  } catch {
    userDefault = undefined
  }
  const style = userDefault ? { showStereoFlags: false, ...pickDocumentStyle(userDefault) } : builtInDocumentStyle()
  documentStore.newDocumentStyle = style
  return { ...style }
}

/** 启动时的第一份空稿在读到用户默认后改用它；期间已换成别的图稿或改过样式的不动。 */
export async function adoptDefaultStyleForStartupDocument(): Promise<void> {
  if (documentStore.documentStyle !== startupDocumentStyle) return
  const style = await defaultDocumentStyle()
  if (documentStore.documentStyle !== startupDocumentStyle) return
  documentStore.documentStyle = style
  if (documentStore.boundEditorTabId === documentStore.activeTabId) applyDocumentPresentation()
}

export interface PresentationHistorySnapshot {
  overrides: ColorOverrideMap
  highlights: HighlightData[]
}

export function presentationHistorySnapshot(): PresentationHistorySnapshot {
  return {
    overrides: cloneColorOverrides(documentStore.colorOverrides),
    highlights: editorService.getHighlights(),
  }
}

export function applyPresentationHistorySnapshot(snapshot: PresentationHistorySnapshot): void {
  documentStore.colorOverrides = cloneColorOverrides(snapshot.overrides)
  documentStore.highlightData = [...snapshot.highlights]
  editorService.applyColorOverrides(documentStore.colorOverrides)
  editorService.setHighlights(documentStore.highlightData)
}

export function applyDocumentPresentation(): void {
  documentStore.suppressChanges += 1
  try {
    editorService.applyOptions({ ...LEGACY_DOCUMENT_STYLE, ...pickDocumentStyle(documentStore.documentStyle) })
    editorService.applyColorOverrides(documentStore.colorOverrides)
    editorService.setHighlights(documentStore.highlightData)
  } finally {
    documentStore.suppressChanges -= 1
  }
}

interface LoadedDocumentPresentation {
  style?: DocumentStyle
  styling?: ColorOverrideMap
  highlights?: HighlightData[]
  brackets?: readonly BracketObject[]
  plates?: readonly PlateObject[]
  equipment?: readonly EquipmentObject[]
  pluginData?: readonly MoldPluginData[]
}

/** Replace the active document's presentation after its structure has been loaded. */
export function loadDocumentPresentation(source: LoadedDocumentPresentation, aligned?: AlignedPresentation): void {
  documentStore.documentStyle = source.style ?? { showStereoFlags: false }
  documentStore.colorOverrides = aligned?.overrides ?? source.styling ?? emptyColorOverrides()
  documentStore.highlightData = aligned?.highlights ?? source.highlights ?? []
  documentStore.bracketObjects = source.brackets?.map((bracket) => ({ ...bracket })) ?? []
  documentStore.plateObjects = source.plates?.map(clonePlate) ?? []
  documentStore.equipmentObjects = source.equipment?.map((item) => ({ ...item })) ?? []
  documentStore.pluginData = source.pluginData ?? []
  documentStore.history = new DocumentHistory()
  applyDocumentPresentation()
}

export function setDocumentPresentation(style?: DocumentStyle, styling?: ColorOverrideMap, highlights?: HighlightData[], brackets?: BracketObject[]): void {
  const { plateObjects, equipmentObjects, pluginData } = documentStore
  loadDocumentPresentation({ style, styling, highlights, brackets, plates: plateObjects, equipment: equipmentObjects, pluginData })
  emit()
}

export function setDocumentStyle(style: DocumentStyle): void {
  documentStore.documentStyle = pickDocumentStyle(style)
  markDirty()
}

export function getDocumentStyle(): DocumentStyle {
  return { ...documentStore.documentStyle }
}

export function getColorOverrides(): ColorOverrideMap {
  return cloneColorOverrides(documentStore.colorOverrides)
}

export function getHighlights(): HighlightData[] {
  // 返回已提交的高亮；试色面板的预览只存在于适配层，不能写进保存/快照。
  return documentStore.highlightData.map((highlight) => ({
    atoms: highlight.atoms ? [...highlight.atoms] : undefined,
    bonds: highlight.bonds ? [...highlight.bonds] : undefined,
    color: highlight.color,
    kind: highlight.kind,
  }))
}

export function setColorOverrides(overrides: ColorOverrideMap, description = '颜色与样式'): void {
  const before = presentationHistorySnapshot()
  documentStore.colorOverrides = cloneColorOverrides(overrides)
  editorService.applyColorOverrides(documentStore.colorOverrides)
  if (!documentStore.performingHistory) {
    documentStore.history.record('presentation', description, before, presentationHistorySnapshot())
  }
  markDirty(true)
}

function hasLabelStyle(style: AtomLabelStyle): boolean {
  return Boolean(style.runs?.length || style.fontFamily || style.underline || style.color || style.chargeCircle || style.chargeScale || style.chargeOffset || style.lonePair ||
    style.lonePairScale || style.lonePairOffset || style.radicalScale || style.radicalOffset)
}

/** A chemical replacement and its typography are one user edit, including undo. */
/** 透视预览不逐次入历史；完成时只记录本次原子的前后坐标，回放不替换整份结构。 */
export function recordPerspectiveChange(before: Array<{ id: number; x: number; y: number }>, after: Array<{ id: number; x: number; y: number }>, selection: EntityRef): void {
  const brackets = cloneBrackets()
  const presentation = presentationHistorySnapshot()
  documentStore.history.record('composite', '结构透视',
    { projection: before.map((point) => ({ ...point })), brackets, presentation, selection, engine: false },
    { projection: after.map((point) => ({ ...point })), brackets, presentation, selection, engine: false })
  markDirty(true)
}

export function editStructureLabel(id: number, label: string, style: AtomLabelStyle): void {  const original = editorService.atomLabel(id)
  const overrides = documentStore.colorOverrides
  if (!original || !label) return
  const previous = overrides.atomLabels?.[id] ?? {}
  const styled = previous.fontFamily !== style.fontFamily || !!previous.underline !== !!style.underline || previous.color !== style.color
    || JSON.stringify(previous.runs ?? []) !== JSON.stringify(style.runs ?? [])
  const relabeled = original !== label
  if (!styled && !relabeled) return
  const brackets = cloneBrackets()
  const before = { brackets, presentation: presentationHistorySnapshot(), engine: relabeled }
  documentStore.suppressChanges += 1
  try {
    if (relabeled) editorService.updateAtomLabel(id, label)
    if (styled) {
      const atomLabels = { ...overrides.atomLabels }
      const next: AtomLabelStyle = {
        ...style,
        chargeCircle: previous.chargeCircle,
        radicalScale: previous.radicalScale,
        radicalOffset: previous.radicalOffset,
        lonePairScale: previous.lonePairScale,
        lonePairOffset: previous.lonePairOffset,
        chargeScale: previous.chargeScale,
        chargeOffset: previous.chargeOffset,
        lonePair: previous.lonePair,
        runs: style.runs?.map(run => ({ ...run })),
      }
      if (hasLabelStyle(next)) atomLabels[id] = next
      else delete atomLabels[id]
      documentStore.colorOverrides = { ...overrides, atomLabels }
      editorService.applyColorOverrides(documentStore.colorOverrides)
    }
  } finally {
    documentStore.suppressChanges -= 1
  }
  documentStore.history.record('composite', '编辑原子标签', before, { brackets, presentation: presentationHistorySnapshot(), engine: relabeled })
  markDirty(true)
}

/** 装饰调整只提交呈现历史，预览不进入保存快照。 */
export type MarkKind = 'charge' | 'radical' | 'lonePair'
export type MarkPatch = Pick<AtomLabelStyle, `${MarkKind}Scale` | `${MarkKind}Offset`>
export function setChargeAppearance(id: number, kind: MarkKind, patch: MarkPatch): void {
  const overrides = documentStore.colorOverrides
  const atomLabels = { ...overrides.atomLabels }
  const previous = atomLabels[id] ?? {}
  const atom = editorService.atomProperties(id)
  if (kind === 'lonePair' ? !previous.lonePair : !atom[kind]) return
  const style = { ...previous, ...patch }
  const size = `${kind}Scale` as const
  const pos = `${kind}Offset` as const
  if (style[size] === previous[size] && style[pos]?.x === previous[pos]?.x && style[pos]?.y === previous[pos]?.y) return
  if (hasLabelStyle(style)) atomLabels[id] = style
  else delete atomLabels[id]
  setColorOverrides({ ...overrides, atomLabels }, '调整原子标记')
}

/** 一次原子操作同时提交化学属性与显示标记，保证撤销/重做成组。 */
export function setAtomMark(
  atomId: number,
  options: { charge?: number | null; radical?: number; chargeCircle?: boolean; lonePair?: boolean },
  description = '原子电荷与电子标记',
): void {
  const overrides = documentStore.colorOverrides
  const previous = overrides.atomLabels?.[atomId] ?? {}
  const nextStyle: AtomLabelStyle = { ...previous }
  if (options.chargeCircle !== undefined) nextStyle.chargeCircle = options.chargeCircle
  if (options.lonePair !== undefined) nextStyle.lonePair = options.lonePair
  const engineChanged = options.charge !== undefined || options.radical !== undefined
  const styleChanged = nextStyle.chargeCircle !== previous.chargeCircle || nextStyle.lonePair !== previous.lonePair
  if (!engineChanged && !styleChanged) return
  const brackets = cloneBrackets()
  const before = { brackets, presentation: presentationHistorySnapshot(), engine: engineChanged }
  documentStore.suppressChanges += 1
  try {
    if (engineChanged) {
      editorService.updateAtomProperties(atomId, {
        ...(options.charge !== undefined && { charge: options.charge }),
        ...(options.radical !== undefined && { radical: options.radical }),
      })
    }
    if (styleChanged) {
      const atomLabels = { ...overrides.atomLabels }
      if (hasLabelStyle(nextStyle)) {
        atomLabels[atomId] = nextStyle
      } else delete atomLabels[atomId]
      documentStore.colorOverrides = { ...overrides, atomLabels }
    }
    if (engineChanged || styleChanged) editorService.applyColorOverrides(documentStore.colorOverrides)
  } finally {
    documentStore.suppressChanges -= 1
  }
  documentStore.history.record('composite', description, before, {
    brackets,
    presentation: presentationHistorySnapshot(),
    engine: engineChanged,
  })
  markDirty(true)
}

export function setHighlight(target: EntityRef, color: string | null): void {
  const before = presentationHistorySnapshot()
  editorService.setHighlight(target, color)
  documentStore.highlightData = editorService.getHighlights()
  if (!documentStore.performingHistory) {
    documentStore.history.record('presentation', '区域高亮', before, presentationHistorySnapshot())
  }
  markDirty(true)
}

export function fillRing(target: EntityRef, color: string | null): void {
  const before = presentationHistorySnapshot()
  editorService.fillRing(target, color)
  documentStore.highlightData = editorService.getHighlights()
  if (!documentStore.performingHistory) {
    documentStore.history.record('presentation', '环填充', before, presentationHistorySnapshot())
  }
  markDirty(true)
}

export function toggleBoldBonds(bondIds?: number[]): void {
  const selected = bondIds ?? editorService.selection().bonds ?? []
  if (selected.length === 0) {
    if (editorService.currentToolId() === 'bond.bold') editorService.selectTool('select', 'rectangle')
    else editorService.selectTool('bond', { type: 1, stereo: 0 }, 'bond.bold')
    return
  }
  setColorOverrides(toggleBondWidths(documentStore.colorOverrides, selected), '切换键宽')
}

export function getBrackets(): BracketObject[] {
  return cloneBrackets()
}

export { withSuppressedChanges }
