import { arrangeDocument } from '../document/documentArrangement'
import { commandById } from '../commands/commandRegistry'
import { documentService } from '../document/documentService'
import { editorService } from '../../ketcher/editorService'
import { emitShellEvent } from '../commands/shellEvents'
import { HIGHLIGHT_COLORS } from '../../ketcher/editorAdapter'
import { SupportedFormat } from '../../ketcher'
import { deleteSelection, editText, openAtomProps, openBondProps } from './contextMenuService'
import { normalizeAngle } from '../document/graphics'
import type { HitResult } from './contextMenuService'

import { officeService } from '../office/officeService'

const commandActions: Record<string, string> = {
  cut: 'edit.cut',
  copy: 'edit.copyOffice',
  office: 'edit.copyOffice',
  smiles: 'edit.copySmiles',
  png: 'edit.copyImage',
  paste: 'edit.paste',
  selectAll: 'edit.selectAll',
  flipH: 'edit.flipH',
  flipV: 'edit.flipV',
  rotate: 'edit.rotate',
  layout: 'structure.layout',
  aromatize: 'structure.aromatize',
  dearomatize: 'structure.dearomatize',
  check: 'structure.check',
  zoomIn: 'view.zoomIn',
  zoomOut: 'view.zoomOut',
  zoomReset: 'view.zoomReset',
  zoomFit: 'view.zoomFit',
  distributeHorizontal: 'arrange.distributeHorizontal',
  distributeVertical: 'arrange.distributeVertical',
}

export async function runContextAction(id: string, hit?: HitResult): Promise<void | false> {
  if (commandActions[id]) {
    await commandById(commandActions[id]).run()
    return
  }
  const selection = editorService.selection()
  if (id.startsWith('highlight-')) {
    const index = Number(id.slice('highlight-'.length))
    const color = HIGHLIGHT_COLORS[index]
    if (!color) throw new Error('高亮颜色无效')
    documentService.setHighlight(selection, color)
    documentService.markDirty()
    return
  }
  const alignModes: Record<string, 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom'> = {
    alignLeft: 'left', alignCenter: 'center', alignRight: 'right',
    alignTop: 'top', alignMiddle: 'middle', alignBottom: 'bottom',
  }
  if (alignModes[id]) {
    arrangeDocument({ align: alignModes[id] })
    return
  }
  switch (id) {
    case 'molV3000':
      return officeService.copySelectionText((ket) => editorService.getMolfileFromKet(ket, 'v3000'))
    case 'molV2000':
      return officeService.copySelectionText((ket) => editorService.getMolfileFromKet(ket, 'v2000'))
    case 'rxnV3000':
      return officeService.copySelectionText((ket) => editorService.getRxnFromKet(ket, 'v3000'))
    case 'cdxml':
      return officeService.copySelectionText((ket) => editorService.formatKet(ket, SupportedFormat.cdxml))
    case 'ket':
      return officeService.copySelectionText((ket) => ket)
    case 'saveTemplate':
      return emitShellEvent('templates:save')
    case 'color':
      return emitShellEvent('color:open')
    case 'highlight':
      documentService.setHighlight(selection, HIGHLIGHT_COLORS[0])
      return
    case 'properties':
      return void commandById('structure.compute').run()
    case 'stereoFlags': {
      const current = editorService.getOptions().showStereoFlags === true
      return editorService.applyOptions({ showStereoFlags: !current })
    }
    case 'valenceWarnings': {
      const current = editorService.getOptions().showValenceWarnings !== false
      return editorService.applyOptions({ showValenceWarnings: !current })
    }
    case 'grid':
      return emitShellEvent('grid:toggle')
    case 'styles':
      return emitShellEvent('settings:open', { page: 'style' })
    case 'import':
      return emitShellEvent('import:open')
    case 'atomProps':
      if (hit?.kind === 'atom') openAtomProps(hit.id)
      return
    case 'bondProps':
      if (hit?.kind === 'bond') openBondProps(hit.id)
      return
    case 'editText':
      if (hit?.kind === 'text') editText(hit.id)
      return
    case 'delete':
      return deleteSelection()
    case 'deleteBracket':
      if (hit?.kind === 'bracket') documentService.deleteBracket(hit.id)
      return
    case 'rotateBracket90':
    case 'rotateBracket180': {
      if (hit?.kind !== 'bracket') return
      const bracket = documentService.getBrackets().find((item) => item.id === hit.id)
      if (!bracket) return
      const step = id === 'rotateBracket90' ? 90 : 180
      documentService.updateBracket({ ...bracket, angle: normalizeAngle((bracket.angle ?? 0) + step) }, '旋转括号')
      return
    }
    case 'rotateBracketCustom':
      if (hit?.kind === 'bracket') emitShellEvent('bracket:rotate', { id: hit.id })
      return
    default:
      throw new Error(`未注册的右键命令：${id}`)
  }
}
