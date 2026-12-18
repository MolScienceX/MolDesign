import { DocumentHistory } from './documentHistory'
import { editorService } from '../../ketcher/editorService'
import { getDocumentFiles, type DialogFilter } from '../../platform'
import { moldBase64ToBytes, parseMoldContainer, sniffMoldFile, type MoldManifest } from './mold/moldContainer'
import { DEFAULT_SAVE_FORMAT, writableFormatForPath } from './chemicalFormats'
import { NATIVE_DOCUMENT_EXTENSION } from '../../../../../shared/branding'
import { applyDocumentPresentation } from './documentPresentation'
import { detachOleSession, saveDocument } from './documentPersistence'
import { documentStore, emit, hasUnsavedDocuments, resetDocumentIdentity, syncDirty, waitForActiveEditor, withSuppressedChanges } from './documentStore'
import { alignFromKet } from './presentationIds'
import { activateDocument, activateDocumentCore, closeActiveDocumentCore, createDocumentTabCore, findTabByReference, isPristineActiveTab } from './documentTabs'
import { emitShellEvent } from '../commands/shellEvents'
import { message } from '../../../../../shared/i18n'
import type { DocumentStyle } from '../../../../../shared/preferences'
import type { ColorOverrideMap, HighlightData } from '../../ketcher/editorAdapter'
import { type BracketObject, type PlateObject, clonePlate, type EquipmentObject } from './graphics'
import type { MoldPluginData } from './mold/pluginData'

import type { DocumentReference, DocumentSource } from '../../platform/documents'

export interface ParsedDocumentSource {
  sourceContent: string
  manifest?: MoldManifest
  pluginData?: MoldPluginData[]
  recoveryCopy?: boolean
  style?: DocumentStyle
  styling?: ColorOverrideMap
  highlights: HighlightData[]
  brackets: BracketObject[]
  plates?: PlateObject[]
  equipment?: EquipmentObject[]
  warnings: string[]
}

export function parseDocumentSource(selected: { path: string; content: string; encoding?: 'base64' }, nativeExtension: string): ParsedDocumentSource {
  const result: ParsedDocumentSource = { sourceContent: selected.content, highlights: [], brackets: [], plates: [], equipment: [], warnings: [] }
  // File adapters encode binary CDX once. Older versions wrote base64 text to disk.
  // Check the VjCD signature before auto-detection can accept an empty stream or SMILES.
  if (/\.cdx$/i.test(selected.path)) {
    const encoded = selected.content.startsWith('Vm1wRFJE') ? atob(selected.content).trim() : selected.content
    if (encoded.length < 12 || !atob(encoded.slice(0, 12)).startsWith('VjCD')) {
      throw new Error(message('document.invalidChemDraw'))
    }
    result.sourceContent = encoded
  }
  if (/\.cdxml$/i.test(selected.path)) {
    result.sourceContent = selected.content.replace(/^\uFEFF/, '')
    if (!/<CDXML(?=[\s/>])/i.test(result.sourceContent)) throw new Error(message('document.invalidChemDraw'))
  }
  if (!selected.path.toLowerCase().endsWith(`.${nativeExtension}`) || selected.encoding !== 'base64') return result
  const bytes = moldBase64ToBytes(selected.content)
  if (sniffMoldFile(bytes) !== 'container') {
    result.sourceContent = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return result
  }
  const parsed = parseMoldContainer(bytes)
  result.sourceContent = parsed.ket
  result.manifest = parsed.manifest
  result.pluginData = parsed.pluginData
  result.recoveryCopy = parsed.recoveryCopy
  result.style = parsed.style
  result.styling = parsed.styling
  result.highlights = parsed.highlights ?? []
  result.brackets = parsed.brackets ?? []
  result.plates = parsed.plates ?? []
  result.equipment = parsed.equipment ?? []
  result.warnings = parsed.warnings
  return result
}

async function loadParsedIntoActiveTab(source: DocumentSource, parsed: ParsedDocumentSource): Promise<boolean> {
  const tabId = documentStore.activeTabId
  const revisionAtStart = documentStore.revision
  const editor = editorService.get()
  const current = () => documentStore.activeTabId === tabId && documentStore.boundEditorTabId === tabId &&
    documentStore.revision === revisionAtStart && editorService.get() === editor
  const struct = await editorService.convertDocument(parsed.sourceContent)
  if (!current()) {
    documentStore.errorHandler('打开文件已中止：文档在打开过程中发生了更改，当前文档未被替换。')
    await syncDirty()
    return false
  }
  const hasPresentation = parsed.styling !== undefined || parsed.highlights.length > 0
  const preserveCoordinates = hasPresentation && parsed.sourceContent.trimStart().startsWith('{')
  await withSuppressedChanges(() => preserveCoordinates
    ? editorService.setMolecule(struct, { preserveCanvasPosition: true })
    : editorService.setMolecule(struct))
  if (!current()) return false
  await withSuppressedChanges(async () => {
    const restore = (editorService as { restoreParagraphFormatsFromKet?: (ket: string) => void }).restoreParagraphFormatsFromKet
    if (typeof restore === 'function') restore(parsed.sourceContent)
  })
  if (!current()) return false
  const styling = parsed.styling ?? { mol: 'mol0', atoms: {}, bonds: {}, bondWidths: {} }
  const aligned = hasPresentation
    ? alignFromKet(parsed.sourceContent, editor!.editor.struct(), { overrides: styling, highlights: parsed.highlights })
    : undefined
  if (aligned && aligned.dropped > 0) parsed.warnings.push('部分颜色或高亮无法对应到结构，已忽略')
  editorService.clearHistory()
  await detachOleSession()
  const selected = { ...source, path: source.ref.displayName }
  const writableFormat = writableFormatForPath(selected.path, parsed.sourceContent)
  documentStore.pluginData = parsed.pluginData ?? []
  documentStore.recoverySource = parsed.recoveryCopy ? source.ref : null
  documentStore.documentRef = writableFormat && !parsed.recoveryCopy ? source.ref : null
  documentStore.filePath = documentStore.documentRef?.localPath ?? null
  documentStore.documentFormat = writableFormat ?? DEFAULT_SAVE_FORMAT
  documentStore.documentName = parsed.recoveryCopy ? source.ref.displayName.replace(/\.mold$/i, '-恢复副本.mold') : source.ref.displayName
  if (parsed.manifest) {
    documentStore.documentId = parsed.manifest.document.id
    documentStore.created = parsed.manifest.document.created
  } else {
    resetDocumentIdentity()
  }
  documentStore.documentStyle = parsed.style ?? { showStereoFlags: false }
  documentStore.colorOverrides = aligned?.overrides ?? styling
  documentStore.highlightData = aligned?.highlights ?? parsed.highlights
  documentStore.bracketObjects = parsed.brackets
  documentStore.plateObjects = (parsed.plates ?? []).map((plate) => clonePlate(plate))
  documentStore.equipmentObjects = parsed.equipment ?? []
  documentStore.history = new DocumentHistory()
  applyDocumentPresentation()
  // 视图复位只是体验优化：没有真实编辑器（单测/无头）时不能影响打开结果
  try { editorService.centerView(preserveCoordinates) } catch { /* 忽略 */ }
  documentStore.dirty = false
  await syncDirty()
  if (parsed.warnings.length > 0) documentStore.errorHandler(parsed.warnings.join('；'))
  return true
}

async function discardCreatedTab(createdTabId: string, previousTabId: string): Promise<void> {
  if (documentStore.activeTabId === createdTabId) await closeActiveDocumentCore()
  if (documentStore.tabOrder.includes(previousTabId) && documentStore.activeTabId !== previousTabId) await activateDocumentCore(previousTabId)
}

async function openSelectedDocument(source: DocumentSource, tabId: string, _revisionAtStart: number): Promise<boolean> {
  await waitForActiveEditor(tabId)
  const duplicate = findTabByReference(source.ref)
  if (duplicate) {
    if (duplicate !== documentStore.activeTabId && !await activateDocumentCore(duplicate)) return false
    emitShellEvent('document:notice', { message: message('document.alreadyOpen').replace('{name}', documentStore.documentName) })
    await syncDirty()
    return true
  }
  const parsed = parseDocumentSource({ ...source, path: source.ref.displayName }, NATIVE_DOCUMENT_EXTENSION)
  const previousTabId = documentStore.activeTabId
  let createdTabId: string | null = null
  if (!isPristineActiveTab()) {
    createdTabId = await createDocumentTabCore()
    if (!createdTabId) return false
    emit()
    await waitForActiveEditor(createdTabId)
  }
  try {
    const loaded = await loadParsedIntoActiveTab(source, parsed)
    if (!loaded && createdTabId) await discardCreatedTab(createdTabId, previousTabId)
    return loaded
  } catch (error) {
    if (createdTabId) await discardCreatedTab(createdTabId, previousTabId)
    throw error
  }
}

export async function openDocument(filters: DialogFilter[]): Promise<boolean> {
  const { activeTabId, revision } = documentStore
  const selected = await getDocumentFiles().open(filters)
  if (!selected) return false
  return openSelectedDocument(selected, activeTabId, revision)
}

export async function openDocumentReference(ref: DocumentReference): Promise<boolean> {
  const { activeTabId, revision } = documentStore
  return openSelectedDocument({ ref, ...await getDocumentFiles().read(ref) }, activeTabId, revision)
}

export async function saveAllAndCloseCore(): Promise<boolean> {
  for (const id of [...documentStore.tabOrder]) {
    if (id !== documentStore.activeTabId && !(await activateDocumentCore(id))) return false
    if (documentStore.dirty && !(await saveDocument({ leavingDocument: true }))) return false
  }
  if (hasUnsavedDocuments()) return false
  await syncDirty()
  return true
}
