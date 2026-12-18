import { fileNameForFormat, saveDocumentFormats, saveFormatLabel, type ChemicalExportFormat, type SaveDocumentFormat } from './chemicalFormats'
import { FORMAT_CAPABILITIES } from './formatCapabilities'
import { EDITOR_ENGINE_BASELINE_VERSION } from '../../ketcher/editorCompatibility'
import { buildMoldContainer, moldBytesToBase64 } from './mold/moldContainer'
import { isRecord } from './mold/manifest'
import { encodeOleContainer } from '../office/oleContainer'
import { getActiveAutosave } from './autosave'
import { unsavedChangesService } from './unsavedChangesService'
import { confirmService } from '../confirmService'
import { emitShellEvent } from '../commands/shellEvents'
import { editorService, type CanvasSnapshot } from '../../ketcher/editorService'
import { alignToKet } from './presentationIds'
import { getPlatform, getDocumentFiles } from '../../platform'
import { assertEditorBoundToActiveTab, documentStore, syncDirty, updatePluginData } from './documentStore'
import { version as appVersion } from '../../../../../package.json'
import { message } from '../../../../../shared/i18n'
import type { DocumentStyle } from '../../../../../shared/preferences'
import type { ColorOverrideMap, HighlightData } from '../../ketcher/editorAdapter'
import type { BracketObject, EquipmentObject, PlateObject } from './graphics'

import { pathReference, type DocumentReference } from '../../platform/documents'

export interface DocumentPresentationOverride {
  style?: DocumentStyle
  styling?: ColorOverrideMap
  highlights?: HighlightData[]
  brackets?: BracketObject[]
  plates?: PlateObject[]
  equipment?: EquipmentObject[]
}

const unsupportedPayloadNodes = [
  ['text', 'texts'],
  ['simpleObject', 'simpleObjects'],
  ['image', 'images'],
  ['multi-tailed-arrow', 'multitailArrows'],
] as const

function describeKetPayload(ket: string) {
  const document: unknown = JSON.parse(ket)
  if (!isRecord(document) || !isRecord(document.root) || !Array.isArray(document.root.nodes)) {
    throw new Error('无法解析画布快照')
  }
  const root = document.root
  const entries: unknown[] = document.root.nodes
  // Resolve only canvas nodes, matching the KET serializer's inline and $ref forms.
  const resolve = (entry: unknown) => {
    if (!isRecord(entry)) return undefined
    const node = !entry.type && typeof entry.$ref === 'string' ? document[entry.$ref] : entry
    return isRecord(node) ? node : undefined
  }
  const types = new Set<string>()
  let hasAtoms = false
  for (const entry of entries) {
    const node = resolve(entry)
    if (typeof node?.type !== 'string') continue
    types.add(node.type)
    if ((node.type === 'molecule' || node.type === 'rgroup') && Array.isArray(node.atoms) && node.atoms.length) {
      hasAtoms = true
    }
  }
  // Struct.isRxn(), used by Office copy, recognizes both arrows and pluses.
  return {
    hasAtoms,
    reaction: types.has('arrow') || types.has('plus'),
    omitted: unsupportedPayloadNodes.filter(([type]) => types.has(type)).map(([, name]): string => name),
    withoutReactionNodes: () => {
      const nodes = entries.filter((entry) => {
        const type = resolve(entry)?.type
        return type !== 'arrow' && type !== 'plus'
      })
      return JSON.stringify({ ...document, root: { ...root, nodes } })
    },
  }
}

function ensureDocumentIdentity() {
  if (!documentStore.documentId || !documentStore.created) {
    documentStore.documentId = crypto.randomUUID()
    documentStore.created = new Date().toISOString()
  }
  return { documentId: documentStore.documentId, created: documentStore.created }
}

export async function createMoldContainer(snapshotSvg?: string, sourceKet?: string, presentation?: DocumentPresentationOverride, pluginData = documentStore.pluginData): Promise<string> {
  const ketcher = editorService.get()
  if (!ketcher) throw new Error('编辑器尚未初始化完成，请稍后重试。')
  const { activeTabId, history, documentId, created, documentStyle } = documentStore
  const snapshot = sourceKet === undefined ? await editorService.getCanvasSnapshot('document') : undefined
  const ket = sourceKet ?? snapshot!.ket
  let aligned = snapshot?.presentation
  if (!aligned && !presentation) {
    const { overrides, highlights } = alignToKet(ketcher.editor.struct(), ket, {
      overrides: documentStore.colorOverrides,
      highlights: documentStore.highlightData,
    })
    aligned = { overrides, highlights, brackets: documentStore.bracketObjects, plates: documentStore.plateObjects, equipment: documentStore.equipmentObjects }
  }
  const rendering = {
    overrides: presentation?.styling ?? aligned?.overrides ?? { mol: 'mol0', atoms: {}, bonds: {}, bondWidths: {} },
    highlights: presentation?.highlights ?? aligned?.highlights ?? [],
    brackets: presentation?.brackets ?? aligned?.brackets ?? [],
    plates: presentation?.plates ?? aligned?.plates ?? [],
    equipment: presentation?.equipment ?? aligned?.equipment ?? [],
  }
  const { hasAtoms, reaction, omitted, withoutReactionNodes } = describeKetPayload(ket)
  let payloadFile: 'structure.mol' | 'reaction.rxn' | undefined
  let payloadContent: string | undefined
  if (hasAtoms) {
    if (!reaction) {
      payloadFile = 'structure.mol'
      payloadContent = await editorService.getMolfileFromKet(ket)
    } else {
      try {
        payloadFile = 'reaction.rxn'
        payloadContent = await editorService.getRxnFromKet(ket, 'v3000')
      } catch {
        try {
          payloadFile = 'structure.mol'
          payloadContent = await editorService.getMolfileFromKet(withoutReactionNodes())
          omitted.push('arrows')
        } catch {
          payloadFile = undefined
          payloadContent = undefined
          documentStore.errorHandler('本次保存未生成通用载荷（第三方软件将无法直接读取本文件结构）')
        }
      }
    }
  }
  const svg = snapshotSvg ?? await editorService.captureCanvasSvg(ket, rendering)
  // An asynchronous conversion can finish after the source tab is no longer active.
  const identity = documentStore.activeTabId === activeTabId && documentStore.history === history
    ? ensureDocumentIdentity()
    : { documentId: documentId ?? crypto.randomUUID(), created: created ?? new Date().toISOString() }
  const bytes = buildMoldContainer({
    ket,
    pluginData,
    payloadFile,
    payloadContent,
    svg,
    style: presentation?.style ?? documentStyle,
    styling: rendering.overrides,
    highlights: rendering.highlights,
    brackets: rendering.brackets,
    plates: rendering.plates,
    equipment: rendering.equipment,
    meta: {
      ...identity,
      appVersion,
      ketcherVersion: EDITOR_ENGINE_BASELINE_VERSION,
      omitted,
    },
  })
  return moldBytesToBase64(bytes)
}

type WritableDocumentFormat = 'mold' | ChemicalExportFormat

const writableFormats = saveDocumentFormats.filter((definition): definition is typeof definition & { value: WritableDocumentFormat } =>
  definition.value !== 'svg' && definition.value !== 'png',
)

function formatDefinition(format: WritableDocumentFormat) {
  return writableFormats.find((definition) => definition.value === format)!
}

async function contentForFormat(format: WritableDocumentFormat): Promise<string> {
  if (format === 'mold') return createMoldContainer()
  switch (format) {
    case 'mol-v2000':
    case 'mol-v3000':
      if (editorService.get()?.containsReaction()) throw new Error('反应结构不能保存为 MOL 单分子文件，请改用 RXN（.rxn）或分子设计文档（.mold）格式。')
      return editorService.getMolfile(format === 'mol-v3000' ? 'v3000' : 'v2000')
    case 'rxn':
      if (!editorService.get()?.containsReaction()) throw new Error('当前文档没有反应箭头，不能保存为 RXN 反应文件。')
      return editorService.getRxn()
    case 'smiles':
      if (editorService.get()?.containsReaction()) throw new Error('反应结构不能保存为单分子 SMILES，请改用 RXN 格式。')
      return editorService.getSmiles()
    case 'sdf':
      return editorService.getSdf()
    case 'cdxml':
      return editorService.getCDXml()
    case 'cdx':
      return editorService.getCDX()
  }
}

function pluginMemberNames(): string[] {
  return documentStore.pluginData.map(({ descriptor }) => `${descriptor.id}（${descriptor.members.join('、')}）`)
}

function confirmPluginLoss(title: string): Promise<boolean> {
  const names = pluginMemberNames()
  return confirmService.request({ title, message: `以下插件数据将被排除：\n${names.join('\n')}`, confirmLabel: '继续', cancelLabel: '取消' })
}

function currentReference(): DocumentReference | null {
  return documentStore.documentRef ?? (documentStore.filePath ? pathReference(documentStore.filePath) : null)
}

function hasStoredDocument(): boolean {
  return Boolean(documentStore.documentRef || documentStore.filePath || documentStore.recoverySource || documentStore.oleSessionId)
}

/** 默认文件名只由结构化文档状态决定：没有绑定/恢复来源/OLE 会话的才是新稿。 */
function defaultFileNameFor(format: SaveDocumentFormat): string {
  const base = hasStoredDocument() ? documentStore.documentName : message('document.untitled')
  return fileNameForFormat(base, format, message('document.untitled'))
}

function sameTarget(target: DocumentReference, other: DocumentReference | string | null): boolean {
  return other !== null && getDocumentFiles().same(target, typeof other === 'string' ? pathReference(other) : other)
}

export async function exportPlainMold(): Promise<boolean> {
  assertEditorBoundToActiveTab('导出二维副本')
  if (!documentStore.pluginData.length || !await confirmPluginLoss('导出纯二维副本')) return false
  const name = defaultFileNameFor('mold').replace(/\.mold$/i, '-二维.mold')
  const selection = await getDocumentFiles().chooseTarget(name, [{ name: '纯二维分子设计文档', extensions: ['mold'] }], 'append')
  if (!selection) return false
  const target = selection.ref
  if (sameTarget(target, currentReference()) || sameTarget(target, documentStore.recoverySource)) throw new Error('请选择新的副本文件名')
  await getDocumentFiles().write(target, { content: await createMoldContainer(undefined, undefined, undefined, []), encoding: 'base64' })
  return true
}

export async function removePluginData(): Promise<boolean> {
  if (!documentStore.pluginData.length || !await confirmPluginLoss('移除当前文档中的插件数据')) return false
  updatePluginData([], '移除插件数据')
  return true
}

interface FormatLoss {
  key: string
  label: string
  count?: number
}

export function describeFormatLoss(format: ChemicalExportFormat): FormatLoss[] {
  const capability = FORMAT_CAPABILITIES[format]
  const objects = editorService.getUnsupportedCanvasObjects()
  const losses: FormatLoss[] = []
  for (const key of ['texts', 'simpleObjects', 'images', 'multitailArrows'] as const) {
    if (objects[key] > 0 && !capability[key]) losses.push({ key, label: message(`format.loss.${key}`), count: objects[key] })
  }
  if (!capability.reactionArrows && editorService.get()?.containsReaction()) {
    losses.push({ key: 'reactionArrows', label: message('format.loss.reactionArrows') })
  }
  if (!capability.coordinates) losses.push({ key: 'coordinates', label: message('format.loss.coordinates') })
  const { atoms, bonds, bondWidths, atomLabels } = documentStore.colorOverrides
  if (Object.keys(atomLabels ?? {}).length || Object.keys(atoms).length || Object.keys(bonds).length || Object.keys(bondWidths ?? {}).length) {
    losses.push({ key: 'colorOverrides', label: message('format.loss.colorOverrides') })
  }
  if (editorService.getHighlights().length) losses.push({ key: 'highlights', label: message('format.loss.highlights') })
  if (documentStore.bracketObjects.length) losses.push({ key: 'brackets', label: message('format.loss.brackets') })
  if (documentStore.plateObjects.length) losses.push({ key: 'plates', label: message('format.loss.plates') })
  if (documentStore.equipmentObjects.length) losses.push({ key: 'equipment', label: message('format.loss.equipment') })
  if (documentStore.pluginData.length) {
    losses.push({ key: 'pluginData', label: `${message('format.loss.pluginData')}（${pluginMemberNames().join('、')}）` })
  }
  return losses
}

function lossMessage(losses: FormatLoss[]): string {
  const items = losses.map(({ label, count }) => count === undefined ? label : `${label} ×${count}`).join('、')
  return message('format.loss.details').replace('{items}', () => items)
}

function formatMessage(key: string, format: ChemicalExportFormat): string {
  return message(key).replace('{format}', () => saveFormatLabel(format))
}

export async function detachOleSession(): Promise<void> {
  const sessionId = documentStore.oleSessionId
  if (!sessionId) return
  documentStore.oleSessionId = null
  await getPlatform().office!.closeOleSession(sessionId)
}

async function writeDocumentTo(target: DocumentReference, format: WritableDocumentFormat): Promise<void> {
  if (sameTarget(target, documentStore.recoverySource)) throw new Error('恢复内容请另存为新文件，以保留原件。')
  const content = await contentForFormat(format)
  await getDocumentFiles().write(target, { content, encoding: formatDefinition(format).binary ? 'base64' : undefined })
}

function bindReference(target: DocumentReference, format: WritableDocumentFormat): void {
  documentStore.documentRef = target
  documentStore.filePath = target.localPath ?? null
  documentStore.documentFormat = format
  documentStore.documentName = target.displayName
}

async function recordSavedRevision(revisionAtStart: number): Promise<void> {
  documentStore.dirty = documentStore.revision !== revisionAtStart
  if (documentStore.dirty) documentStore.history.invalidateSavePoint()
  else documentStore.history.markSaved()
  await syncDirty()
}

async function bindSavedTarget(target: DocumentReference, revisionAtStart: number): Promise<void> {
  bindReference(target, 'mold')
  await recordSavedRevision(revisionAtStart)
}

async function saveMoldTo(target: DocumentReference): Promise<boolean> {
  const revisionAtStart = documentStore.revision
  ensureDocumentIdentity()
  await writeDocumentTo(target, 'mold')
  await bindSavedTarget(target, revisionAtStart)
  return true
}

export async function exportCopyTo(target: DocumentReference, format: ChemicalExportFormat): Promise<boolean> {
  if (sameTarget(target, currentReference())) throw new Error(message('format.export.ownTarget'))
  const losses = describeFormatLoss(format)
  if (losses.length && !await confirmService.request({
    title: formatMessage('format.export.title', format),
    message: lossMessage(losses),
    confirmLabel: message('format.export.continue'),
    cancelLabel: message('format.cancel'),
  })) return false

  await writeDocumentTo(target, format)
  emitShellEvent('document:notice', { message: formatMessage('format.export.done', format) })
  return true
}

export async function exportCopy(format: ChemicalExportFormat): Promise<boolean> {
  assertEditorBoundToActiveTab('导出')
  const { extension } = formatDefinition(format)
  const selection = await getDocumentFiles().chooseTarget(
    defaultFileNameFor(format), [{ name: saveFormatLabel(format), extensions: [extension] }], 'append',
  )
  return selection ? exportCopyTo(selection.ref, format) : false
}

export function createOleDocumentContainer(
  svg: string,
  sourceKet: string,
  selectionPresentation?: DocumentPresentationOverride,
  documentPresentation?: CanvasSnapshot['presentation'],
): Promise<string> {
  // Selection copies carry a remapped subset of atoms and must not inherit whole-document plugin records.
  const presentation = selectionPresentation ?? (documentPresentation ? {
    styling: documentPresentation.overrides,
    highlights: documentPresentation.highlights,
    brackets: documentPresentation.brackets,
    plates: documentPresentation.plates,
    equipment: documentPresentation.equipment,
  } : undefined)
  return createMoldContainer(svg, sourceKet, presentation, selectionPresentation ? [] : documentStore.pluginData).then(encodeOleContainer)
}

async function saveOleDocument(sessionId: string): Promise<boolean> {
  const tabId = documentStore.activeTabId
  const draftId = documentStore.draftId
  const revisionAtStart = documentStore.revision
  const snapshot = await editorService.getCanvasSnapshot('document')
  const svg = await editorService.captureCanvasSvg(snapshot.ket, snapshot.presentation)
  const ket = await createOleDocumentContainer(svg, snapshot.ket, undefined, snapshot.presentation)
  if (documentStore.activeTabId !== tabId || documentStore.boundEditorTabId !== tabId
    || documentStore.oleSessionId !== sessionId || documentStore.revision !== revisionAtStart) {
    throw new Error(message('office.editChangedDuringSave'))
  }
  await getPlatform().office!.commitOleSession({ sessionId, ket, svg })
  await recordSavedRevision(revisionAtStart)
  // Save All can close this renderer immediately. Drain earlier writes and retire only the committed draft.
  if (!documentStore.dirty && documentStore.draftId === draftId) await getActiveAutosave()?.removeDraft(draftId)
  return true
}

async function writableTarget(ref: DocumentReference, format: WritableDocumentFormat): Promise<DocumentReference | null> {
  const files = getDocumentFiles()
  if (await files.canWrite(ref)) return ref
  const { extension } = formatDefinition(format)
  const selection = await files.chooseTarget(ref.localPath ?? ref.displayName, [{ name: saveFormatLabel(format), extensions: [extension] }], 'exact')
  return selection?.ref ?? null
}

async function saveExchangeDocument(ref: DocumentReference, format: ChemicalExportFormat): Promise<boolean> {
  const losses = describeFormatLoss(format)
  const lossy = losses.length > 0
  if (lossy) {
    const choice = await confirmService.choose({
      title: formatMessage('format.save.lossTitle', format),
      message: lossMessage(losses),
      options: [
        { id: 'mold', label: message('format.save.asMold'), primary: true },
        { id: 'write', label: formatMessage('format.save.writeBack', format) },
        { id: 'cancel', label: message('format.cancel') },
      ],
    })
    if (choice === 'mold') return saveDocumentAs('mold', true)
    if (choice !== 'write') return false
  }

  const target = await writableTarget(ref, format)
  if (!target) return false
  if (lossy && !sameTarget(target, ref)) throw new Error(message('format.save.originalTarget'))
  const revisionAtStart = documentStore.revision
  await writeDocumentTo(target, format)
  if (lossy) {
    documentStore.history.invalidateSavePoint()
    documentStore.dirty = true
    await syncDirty()
    emitShellEvent('document:notice', { message: formatMessage('format.save.writeBackDone', format) })
  } else {
    bindReference(target, format)
    await recordSavedRevision(revisionAtStart)
  }
  return true
}

export async function saveDocument({ leavingDocument = false } = {}): Promise<boolean> {
  assertEditorBoundToActiveTab('保存')
  if (documentStore.oleSessionId && !documentStore.recoverySource) {
    if (!documentStore.dirty) return true
    if (!leavingDocument) throw new Error(message('office.saveWhenClosing'))
    return saveOleDocument(documentStore.oleSessionId)
  }
  const { documentFormat } = documentStore
  if ((documentStore.pluginData.length && documentFormat !== 'mold') || documentFormat === 'svg' || documentFormat === 'png') {
    return saveDocumentAs('mold', true)
  }
  const ref = currentReference()
  if (!ref) return saveDocumentAs('mold', true)
  if (documentFormat !== 'mold') return saveExchangeDocument(ref, documentFormat)
  const target = await writableTarget(ref, 'mold')
  return target ? saveMoldTo(target) : false
}

export async function saveDocumentAs(preferredFormat: 'mold' = 'mold', nativeOnly = false): Promise<boolean> {
  assertEditorBoundToActiveTab('另存为')
  const availableFormats = nativeOnly ? [formatDefinition('mold')] : writableFormats
  const selection = await getDocumentFiles().chooseTarget(
    defaultFileNameFor(preferredFormat),
    availableFormats.map((format) => ({ name: saveFormatLabel(format.value), extensions: [format.extension] })),
    'append',
  )
  if (!selection) {
    await syncDirty()
    return false
  }
  const selectedFormat = availableFormats[selection.formatIndex]
  if (!selectedFormat) throw new Error('系统保存对话框返回了不支持的文件类型')
  if (selectedFormat.value !== 'mold') return exportCopyTo(selection.ref, selectedFormat.value)
  await saveMoldTo(selection.ref)
  await detachOleSession()
  return true
}

export async function confirmUnsaved(): Promise<boolean> {
  if (!documentStore.dirty) return true
  const choice = await unsavedChangesService.request()
  if (choice === 'cancel') return false
  if (choice === 'discard') return true
  return await saveDocument({ leavingDocument: true }) && !documentStore.dirty
}
