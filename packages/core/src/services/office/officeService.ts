import { matchesInstance } from '../../ketcher/sessionOperations'
import { documentStore } from '../document/documentStore'
import { documentService } from '../document/documentService'
import { getPlatform } from '../../platform'
import { editorService } from '../../ketcher/editorService'
import type { OfficeInsertRequest } from '../../platform'
import { exceedsMolfileV2000Limit, KetSerializer, SupportedFormat } from '../../ketcher'
import { emitShellEvent } from '../commands/shellEvents'
import { getSelectedBrackets } from '../canvas/bracketSelection'

let copyQueue: Promise<unknown> = Promise.resolve()

// Queued copies must still refer to the same document, editor and selection when they run.
function clipboardTarget() {
  const { activeTabId, revision, history } = documentStore
  const editor = editorService.get()
  if (!editor) throw new Error('编辑器尚未初始化完成，请稍后重试。')
  const selection = JSON.stringify({ engine: editorService.selection(), brackets: getSelectedBrackets() })
  return () => documentStore.activeTabId === activeTabId && documentStore.history === history &&
    documentStore.revision === revision && editorService.get() === editor &&
    JSON.stringify({ engine: editorService.selection(), brackets: getSelectedBrackets() }) === selection
}

function copyFromCanvas<T>(copy: (checkTarget: () => void) => Promise<T>, requireSelection = true): Promise<T | false> {
  if (requireSelection && !editorService.hasSelection() && getSelectedBrackets().length === 0) return Promise.resolve(false)
  const current = clipboardTarget()
  const checkTarget = () => {
    if (!current()) throw new Error('文档或选区已更改，请重新复制。')
  }
  const result = copyQueue.then(async () => {
    try {
      checkTarget()
      return await copy(checkTarget)
    } catch (error) {
      throw new Error(`复制失败：${error instanceof Error ? error.message : String(error)}`)
    }
  })
  copyQueue = result.then(() => undefined, () => undefined)
  return result
}

function pasteStructureTarget() {
  const { activeTabId, documentId, revision, history } = documentStore
  const editor = editorService.get()
  const session = documentStore.editorSessions.get(activeTabId)
  if (!editor) throw new Error('编辑器尚未初始化完成，请稍后重试。')
  if (!session || !matchesInstance(session.adapter, editor) || documentStore.boundEditorTabId !== activeTabId) {
    throw new Error('编辑器会话尚未就绪，请稍后重试。')
  }
  const sessionRevision = session.revision
  // Copying an unsaved document to Office may assign its first ID without changing the draft.
  return () => documentStore.activeTabId === activeTabId && documentStore.boundEditorTabId === activeTabId &&
    (documentId === null || documentStore.documentId === documentId) && documentStore.history === history &&
    documentStore.revision === revision && editorService.get() === editor &&
    documentStore.editorSessions.isRevisionCurrent(session, sessionRevision)
}

function isTextEditingElement(element: Element | null): element is HTMLElement {
  return element !== null && !element.hasAttribute('data-cliparea') && (element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement || (element instanceof HTMLElement && element.isContentEditable))
}

async function recordClipboardFingerprint(expectedKet?: string): Promise<void> {
  const clipboard = getPlatform().clipboard
  if (clipboard.fingerprint) {
    const fingerprint = await clipboard.fingerprint(expectedKet).catch(() => null)
    editorService.setInternalClipboardFingerprint(fingerprint)
  }
}

export const officeService = {
  copyToOffice() {
    return copyFromCanvas(copyToOfficeInternal)
  },

  copyCanvas() {
    if (getPlatform().capabilities.officeOle) {
      return copyFromCanvas((checkTarget) => copyToOfficeInternal(checkTarget, 'document'), false)
    }
    return copyFromCanvas(async (checkTarget) => {
      await editorService.copyInternal(checkTarget, 'document')
      await recordClipboardFingerprint()
      checkTarget()
      emitShellEvent('office:copy-result', { result: 'internal' })
    }, false)
  },

  copyInternal() {
    return copyFromCanvas(async (checkTarget) => {
      await editorService.copyInternal(checkTarget)
      await recordClipboardFingerprint()
      emitShellEvent('office:copy-result', { result: 'internal' })
    })
  },

  copySelectionText(serialize: (ket: string) => string | Promise<string>, kind?: 'smiles') {
    return copyFromCanvas(async (checkTarget) => {
      const ket = await editorService.getSelectionKet()
      checkTarget()
      const text = await serialize(ket)
      checkTarget()
      await getPlatform().clipboard.writeTextClipboard(text)
      editorService.clearInternalClipboard()
      if (kind) emitShellEvent('office:copy-result', { result: kind })
    })
  },

  copyImage() {
    return copyFromCanvas(async (checkTarget) => {
      const { canvasSvgToPng } = await import('../export/exportService')
      checkTarget()
      const snapshot = await editorService.getCanvasSnapshot()
      checkTarget()
      const png = await canvasSvgToPng(await editorService.captureCanvasSvg(snapshot.ket, snapshot.presentation))
      checkTarget()
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
      editorService.clearInternalClipboard()
    })
  },

  async cutSelection() {
    if (!editorService.hasSelection()) return false
    const current = clipboardTarget()
    if (!getPlatform().capabilities.officeOle) {
      await copyFromCanvas(async (checkTarget) => {
        await editorService.copyInternal(checkTarget)
        await recordClipboardFingerprint()
      })
      if (!current()) return false
      editorService.deleteSelection()
      return true
    }
    let result: Awaited<ReturnType<typeof officeService.copyToOffice>>
    try {
      result = await officeService.copyToOffice()
    } catch (error) {
      if (!current()) return false
      throw error
    }
    if (!current()) return false
    if (result) editorService.deleteSelection()
    return result
  },

  async paste() {
    const activeElement = document.activeElement
    if (isTextEditingElement(activeElement)) {
      const current = () => activeElement.isConnected && document.activeElement === activeElement && isTextEditingElement(activeElement)
      await copyQueue
      if (!current()) return false
      const text = await getPlatform().clipboard.readTextClipboard()
      return current() && document.execCommand('insertText', false, text)
    }

    const current = pasteStructureTarget()
    await copyQueue
    if (!current()) return false
    const clipboard = getPlatform().clipboard
    let fingerprint: string | null | undefined
    try {
      fingerprint = await clipboard.fingerprint?.()
    } catch (error) {
      if (!current()) return false
      editorService.clearInternalClipboard()
      throw error
    }
    if (!current()) return false
    if (editorService.hasInternalClipboard(fingerprint)) return editorService.pasteInternal(current)
    if (fingerprint !== undefined) editorService.clearInternalClipboard()
    let source = await clipboard.readKetClipboard()
    if (!current()) return false
    if (fingerprint !== undefined && !source.trim()) {
      source = await clipboard.readTextClipboard()
      if (!current()) return false
    }
    if (!source || (fingerprint !== undefined && !source.trim())) throw new Error('剪贴板中没有可粘贴的结构。')
    return editorService.pasteKet(source, current)
  },

  async insertOffice(host: OfficeInsertRequest['host']) {
    const { documentName, activeTabId } = documentService.getState()
    const extension = host === 'word' ? 'docx' : 'pptx'
    const baseName = documentName.replace(/\.[^.]+$/, '') || '未命名'
    const dialogs = getPlatform().dialogs
    if (!dialogs) throw new Error('Office Package 插入需要本地文件对话框')
    const selection = await dialogs.saveFileDialog(
      `${baseName}-Office.${extension}`,
      [
        {
          name: host === 'word' ? 'Word 文档' : 'PowerPoint 演示文稿',
          extensions: [extension],
        },
      ],
    )
    if (!selection) {
      return false
    }

    if (documentService.getState().activeTabId !== activeTabId) return false
    const saved = await documentService.save()
    if (!saved) {
      return false
    }

    const { filePath } = documentService.getState()
    if (!filePath?.toLowerCase().endsWith('.mold')) {
      throw new Error('旧版 Package 插入要求先使用“保存”创建分子设计文档（.mold）。日常 Office 编辑请直接 Ctrl+C 复制。')
    }

    if (documentService.getState().activeTabId !== activeTabId) return false
    await getPlatform().office!.insertOffice({
      host,
      documentPath: selection.path,
      moleculePath: filePath,
    })
    return true
  },
}

async function copyToOfficeInternal(checkTarget: () => void, scope: 'selection-or-document' | 'document' = 'selection-or-document') {
  const snapshot = await editorService.getCanvasSnapshot(scope)
  checkTarget()
  const { ket, presentation } = snapshot
  const structure = new KetSerializer().deserialize(ket)
  const containsReaction = structure.isRxn()
  const exceedsV2000 = exceedsMolfileV2000Limit(structure)
  const bracketsOnly = snapshot.scope === 'selection' && presentation.brackets.length > 0 && structure.isBlank()
  const exchange = bracketsOnly ? {} : {
    CdxBase64: await editorService.formatKet(ket, SupportedFormat.cdx),
    Cdxml: await editorService.formatKet(ket, SupportedFormat.cdxml),
    Mol: containsReaction ? undefined : await editorService.getMolfileFromKet(ket, exceedsV2000 ? 'v3000' : 'v2000'),
    Smiles: containsReaction ? undefined : await editorService.formatKet(ket, SupportedFormat.smiles),
    Sdf: containsReaction ? undefined : await editorService.formatKet(ket, exceedsV2000 ? SupportedFormat.sdfV3000 : SupportedFormat.sdf),
  }
  checkTarget()
  const svg = await editorService.captureCanvasSvg(ket, presentation)
  let rxn = containsReaction ? await editorService.getRxnFromKet(ket) : undefined
  if (rxn && exceedsV2000 && !hasValidRxnCounts(rxn)) {
    checkTarget()
    rxn = await editorService.getRxnFromKet(ket, 'v3000')
  }
  checkTarget()
  const oleKet = await documentService.createOleDocumentContainer(svg, ket, snapshot.scope === 'selection' ? {
    // Keep the same persisted style as a whole drawing. Engine options include viewport and UI state.
    styling: presentation.overrides,
    highlights: presentation.highlights,
    brackets: presentation.brackets,
    plates: presentation.plates,
    equipment: presentation.equipment,
  } : undefined, snapshot.scope === 'document' ? presentation : undefined)

  checkTarget()
  await editorService.copyInternal(checkTarget, scope)
  checkTarget()
  const result = await getPlatform().office!.copyToOffice({
    ...exchange,
    Ket: ket,
    OleKet: oleKet,
    Rxn: rxn,
    Svg: svg,
  })
  checkTarget()
  await recordClipboardFingerprint(snapshot.ket)
  checkTarget()
  // 唯一收口：所有复制入口（菜单/快捷键/工具栏/右键）都经过这里，只发射一次结果事件。
  emitShellEvent('office:copy-result', { result })
  return result
}

function hasValidRxnCounts(rxn: string): boolean {
  const lines = rxn.split(/\r?\n/)
  if (lines[0].trimEnd() === '$RXN V3000') return true
  const counts = lines[4]?.trimEnd() ?? ''
  const fields = counts.match(/.{3}/g) ?? []
  const components = lines.flatMap((line, index) => line.trimEnd() === '$MOL' ? [index] : [])
  // V2000 RXN has separate three-column role counts and a CTAB for each component.
  // A large reaction can still fit, but an overflowing CTAB shifts the V2000 stamp out of column 35.
  return lines[0].trimEnd() === '$RXN' &&
    (counts.length === 6 || counts.length === 9) &&
    fields.every(field => /^ *\d+$/.test(field)) &&
    fields.reduce((sum, field) => sum + Number(field), 0) === components.length &&
    components.every(index => /^.{33} V2000$/.test(lines[index + 4]?.trimEnd() ?? ''))
}
