import { documentService } from '../document/documentService'
import { getPlatform } from '../../platform'
import { editorService } from '../../ketcher/editorService'
import { decodeOleContainer } from './oleContainer'
import { moldBase64ToBytes, parseMoldContainer } from '../document/mold/moldContainer'
import { emptyColorOverrides, loadDocumentPresentation } from '../document/documentPresentation'
import { documentStore } from '../document/documentStore'
import { alignFromKet } from '../document/presentationIds'

export const oleDocumentService = {
  async open(sessionId: string) {
    const embedded = await getPlatform().office!.openOleSession(sessionId)
    const container = decodeOleContainer(embedded)
    if (container) {
      const parsed = parseMoldContainer(moldBase64ToBytes(container), {
        legacyOfficeOptionKeys: new Set(Object.keys(editorService.getOptions())),
      })
      const hasPresentation = parsed.styling !== undefined || (parsed.highlights?.length ?? 0) > 0
      const preserveCoordinates = hasPresentation && parsed.ket.trimStart().startsWith('{')
      await documentService.withSuppressedChanges(() => preserveCoordinates
        ? editorService.setMolecule(parsed.ket, { preserveCanvasPosition: true })
        : editorService.setMolecule(parsed.ket))
      const aligned = hasPresentation
        ? alignFromKet(parsed.ket, editorService.get()!.editor.struct(), {
          overrides: parsed.styling ?? emptyColorOverrides(),
          highlights: parsed.highlights ?? [],
        })
        : undefined
      if (aligned && aligned.dropped > 0) parsed.warnings.push('部分颜色或高亮无法对应到结构，已忽略')
      editorService.clearHistory()
      documentService.setOleSession(sessionId, () => {
        documentStore.documentId = parsed.manifest.document.id
        documentStore.created = parsed.manifest.document.created
        if (parsed.recoveryCopy) documentStore.recoverySource = documentStore.documentName
        loadDocumentPresentation(parsed, aligned)
      })
      if (preserveCoordinates) editorService.centerView(true)
      if (parsed.warnings.length) documentStore.errorHandler(parsed.warnings.join('；'))
      return
    }

    await documentService.withSuppressedChanges(() => editorService.setMolecule(embedded))
    editorService.clearHistory()
    documentService.setOleSession(sessionId)
  },
}
