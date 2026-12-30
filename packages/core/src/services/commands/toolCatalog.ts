import { message, sessionLocale } from '../../../../../shared/i18n'
import { findStereoAtoms } from '../../ketcher'
import { editorService } from '../../ketcher/editorService'
import { documentService } from '../document/documentService'
import { templateService } from '../template/templateService'
import { functionalGroupTemplates } from '../../../../../shared/functionalGroups'
import { drawingBindings, drawingKeys, keyName } from './drawingKeys'
import { registerCommand } from './commandRegistry'
import { emitShellEvent } from './shellEvents'
import { getActiveArrowMode } from '../canvas/arrowKinds'
import type { MolToolName } from '../../ketcher/editorAdapter'

export interface ToolButtonDefinition {
  id: string
  title: string
  icon: string
  testId: string
  tool?: MolToolName
  opts?: unknown
  command?: string
  children?: ToolButtonDefinition[]
}

export const toolGroups: Array<{ id: string; title: string; buttons: ToolButtonDefinition[] }> = [
  {
    id: 'selection',
    title: '选择与画布',
    buttons: [
      { id: 'select:rectangle', title: '选中', icon: 'select-rectangle', testId: 'select-rectangle', tool: 'select', opts: 'rectangle' },
      { id: 'eraser', title: '橡皮擦', icon: 'erase', testId: 'erase', tool: 'eraser' },
    ],
  },
  {
    id: 'bonds',
    title: '化学键',
    buttons: [
      { id: 'bond.single', title: '单键', icon: 'bond-single', testId: 'bonds', tool: 'bond', opts: { type: 1, stereo: 0 } },
      { id: 'bond.double', title: '双键', icon: 'bond-double', testId: 'bond-double', tool: 'bond', opts: { type: 2, stereo: 0 } },
      { id: 'bond.triple', title: '三键', icon: 'bond-triple', testId: 'bond-triple', tool: 'bond', opts: { type: 3, stereo: 0 } },
      { id: 'bond.aromatic', title: '芳香键', icon: 'bond-aromatic', testId: 'bond-aromatic', tool: 'bond', opts: { type: 4, stereo: 0 } },
      { id: 'bond.up', title: '楔形键（上）', icon: 'bond-up', testId: 'bond-up', tool: 'bond', opts: { type: 1, stereo: 1 } },
      { id: 'bond.down', title: '楔形键（下）', icon: 'bond-down', testId: 'bond-down', tool: 'bond', opts: { type: 1, stereo: 6 } },
      { id: 'bond.either', title: '虚线键', icon: 'bond-updown', testId: 'bond-updown', tool: 'bond', opts: { type: 1, stereo: 4 } },
      { id: 'bond.dative', title: '配位键', icon: 'bond-dative', testId: 'bond-dative', tool: 'bond', opts: { type: 9, stereo: 0 } },
      { id: 'bond.hydrogen', title: '氢键', icon: 'bond-hydrogen', testId: 'bond-hydrogen', tool: 'bond', opts: { type: 10, stereo: 0 } },
      { id: 'bond.bold', title: '加粗键', icon: 'bond-bold', testId: 'bond-bold', tool: 'bond', opts: { type: 1, stereo: 0 } },
      { id: 'bond.singleDouble', title: '单双键变体', icon: 'bond-singledouble', testId: 'bond-singledouble', tool: 'bond', opts: { type: 5, stereo: 0 } },
      { id: 'bond.chain', title: '链工具', icon: 'chain', testId: 'chain', tool: 'chain' },
    ],
  },
  {
    id: 'rings',
    title: '基础结构',
    buttons: [
      { id: 'template.benzene', title: '苯环', icon: 'template-0', testId: 'template-0', command: 'template-0' },
      { id: 'template.cyclopentadiene', title: '环戊二烯', icon: 'template-1', testId: 'template-1', command: 'template-1' },
      { id: 'template.cyclohexane', title: '环己烷', icon: 'template-2', testId: 'template-2', command: 'template-2' },
      { id: 'template.cyclopentane', title: '环戊烷', icon: 'template-3', testId: 'template-3', command: 'template-3' },
      { id: 'template.cyclopropane', title: '环丙烷', icon: 'template-4', testId: 'template-4', command: 'template-4' },
      { id: 'template.cyclobutane', title: '环丁烷', icon: 'template-5', testId: 'template-5', command: 'template-5' },
      { id: 'template.cycloheptane', title: '环庚烷', icon: 'template-6', testId: 'template-6', command: 'template-6' },
      { id: 'template.cyclooctane', title: '环辛烷', icon: 'template-7', testId: 'template-7', command: 'template-7' },
      { id: 'template.experimental', title: '实验模板', icon: 'template-exp', testId: 'template-exp', command: 'template-exp' },
      { id: 'template.library', title: '结构模板', icon: 'template-lib', testId: 'template-lib', command: 'template-lib' },
    ],
  },
  {
    id: 'annotation',
    title: '标注与基团',
    buttons: [
      { id: 'reaction.arrow', title: '反应箭头', icon: 'reaction-arrow-open-angle', testId: 'reaction-arrow-open-angle', command: 'reaction-arrow-open-angle' },
      { id: 'reaction.plus', title: '加号', icon: 'reaction-plus', testId: 'reaction-plus', tool: 'reactionplus' },
      {
        id: 'bracket.square', title: '方括号', icon: 'bracket-square', testId: 'bracket-square', tool: 'bracket', opts: { kind: 'square' },
        children: [
          { id: 'bracket.square.expanded', title: '方括号', icon: 'bracket-square', testId: 'bracket-square-choice', tool: 'bracket', opts: { kind: 'square' } },
          { id: 'bracket.round', title: '圆括号', icon: 'bracket-round', testId: 'bracket-round', tool: 'bracket', opts: { kind: 'round' } },
          { id: 'bracket.curly', title: '花括号', icon: 'bracket-curly', testId: 'bracket-curly', tool: 'bracket', opts: { kind: 'curly' } },
        ],
      },
      {
        id: 'reaction.rgroup', title: 'R 基', icon: 'rgroup-label', testId: 'rgroup-label', tool: 'rgroupatom',
        children: [
          { id: 'reaction.rgroup', title: 'R 基', icon: 'rgroup-label', testId: 'rgroup-choice', tool: 'rgroupatom' },
          { id: 'rgroup.me', title: '甲基 Me', icon: 'group-me', testId: 'group-me', command: 'groups.me' },
          { id: 'rgroup.et', title: '乙基 Et', icon: 'group-et', testId: 'group-et', command: 'groups.et' },
          { id: 'rgroup.ph', title: '苯基 Ph', icon: 'group-ph', testId: 'group-ph', command: 'groups.ph' },
        ],
      },
      {
        id: 'reaction.chargePlus', title: '正电荷', icon: 'charge-plus-circle', testId: 'charge-plus', tool: 'charge', opts: { charge: 1, circle: true },
        children: [
          { id: 'chargePlus.plain', title: '普通正号', icon: 'charge-plus', testId: 'charge-plus-plain', tool: 'charge', opts: { charge: 1 } },
          { id: 'chargePlus.circle', title: '带圈正号', icon: 'charge-plus-circle', testId: 'charge-plus-circle', tool: 'charge', opts: { charge: 1, circle: true } },
          { id: 'chargePlus.radical', title: '自由基正离子', icon: 'charge-plus-radical', testId: 'charge-plus-radical', tool: 'charge', opts: { charge: 1, radical: true } },
        ],
      },
      {
        id: 'reaction.chargeMinus', title: '负电荷', icon: 'charge-minus-circle', testId: 'charge-minus', tool: 'charge', opts: { charge: -1, circle: true },
        children: [
          { id: 'chargeMinus.plain', title: '普通负号', icon: 'charge-minus', testId: 'charge-minus-plain', tool: 'charge', opts: { charge: -1 } },
          { id: 'chargeMinus.circle', title: '带圈负号', icon: 'charge-minus-circle', testId: 'charge-minus-circle', tool: 'charge', opts: { charge: -1, circle: true } },
          { id: 'chargeMinus.radical', title: '自由基负离子', icon: 'charge-minus-radical', testId: 'charge-minus-radical', tool: 'charge', opts: { charge: -1, radical: true } },
        ],
      },
      { id: 'reaction.enhancedStereo', title: '增强立体化学', icon: 'enhanced-stereo', testId: 'enhanced-stereo', command: 'enhanced-stereo' },
      {
        id: 'reaction.radical', title: '自由基', icon: 'radical', testId: 'radical', tool: 'radical',
        children: [
          { id: 'radical.dot', title: '自由基', icon: 'radical', testId: 'radical-dot', tool: 'radical' },
          { id: 'radical.lonePair', title: '孤对电子', icon: 'lone-pair', testId: 'lone-pair', tool: 'lonePair' },
        ],
      },
    ],
  },
  {
    id: 'shapes',
    title: '图形与图片',
    buttons: [
      { id: 'reaction.line', title: '直线', icon: 'shape-line', testId: 'shape-line', tool: 'simpleobject', opts: 'line' },
      { id: 'reaction.rectangle', title: '矩形', icon: 'shape-rectangle', testId: 'shape-rectangle', tool: 'simpleobject', opts: 'rectangle' },
      { id: 'reaction.ellipse', title: '椭圆', icon: 'shape-ellipse', testId: 'shape-ellipse', tool: 'simpleobject', opts: 'ellipse' },
      { id: 'reaction.image', title: '图片', icon: 'image', testId: 'image', tool: 'images' },
    ],
  }
]

const toolHelp: Record<string, string> = {
  'bond.bold': '选中已有键可切换加粗；无选区时，接下来绘制的单键使用粗线。',
  'bracket.square': '拖拽绘制一对方括号，可移动或删除。',
  'bracket.round': '拖拽绘制一对圆括号，可移动或删除。',
  'bracket.curly': '拖拽绘制一对花括号，可移动或删除。',
  'reaction.enhancedStereo': '为选中的手性中心设置 & / or 增强立体化学标记。',
  'reaction.rotate': '拖动以旋转选中的结构或对象。',
  'reaction.image': '在画布中插入图片对象。',
  'template.library': '在左侧按钮旁打开结构模板分类，选择模板后在画布放置，也可保存当前选区。',
  'template.experimental': '短点后在画布拖出色谱板，长按展开实验模板。',
}

export function toolTooltip(button: ToolButtonDefinition): string {
  const keys = drawingKeys()
  const shortcut = drawingBindings.filter(row => row.scope === 'canvas' && row.action === button.id)
    .map(row => keyName(keys[row.id])).filter(Boolean).join(' / ')
  if (sessionLocale() === 'en') return [message(button.id, button.title), shortcut].filter(Boolean).join('\n')
  const drawingBold = button.id === 'bond.bold' && editorService.currentToolId() === 'bond.bold'
  const help = drawingBold ? '正在绘制粗键，Esc 退出。' : toolHelp[button.id] ?? `使用“${button.title}”完成对应的画布编辑操作。`
  return [button.title, help, shortcut && `快捷键：${shortcut}`].filter(Boolean).join('\n')
}

export function runToolButton(button: ToolButtonDefinition): void {
  if (button.id === 'template.library') {
    emitShellEvent('templates:open')
    return
  }
  if (button.id === 'template.experimental') {
    emitShellEvent('experimental-templates:open')
    return
  }
  if (button.id === 'reaction.arrow') {
    // 第四参必须保持 undefined：传 nativeTestId 会优先点击原生 open-angle，导致 opts 被忽略
    editorService.selectTool('reactionarrow', getActiveArrowMode(), button.id, undefined)
    return
  }
  if (button.id === 'bond.bold') {
    documentService.toggleBoldBonds()
    return
  }
  if (button.id === 'reaction.rotate') {
    editorService.rotateSelection()
    return
  }
  if (button.id === 'reaction.enhancedStereo') {
    const editor = editorService.get()
    const stereoAtoms = editor ? findStereoAtoms(editor.editor.struct(), editorService.selection().atoms) : []
    if (stereoAtoms.length === 0) {
      emitShellEvent('document:changed', { message: message('stereo.noCenter', '请先绘制/选中手性中心（原子或楔形键）再设置增强立体化学') })
      return
    }
    emitShellEvent('document:changed', { message: message('stereo.selected', '已选中手性中心：在弹窗中选择 & 或 or 组后应用；画布会显示组标记。') })
    editorService.selectTool('enhancedStereo', undefined, button.id, button.command)
    return
  }
  if (button.command) {
    if (button.command.startsWith('groups.')) {
      const id = button.command.slice('groups.'.length)
      const template = functionalGroupTemplates.find((item) => item.id === `group-${id}`)
      if (template) void templateService.select(template)
      return
    }
    editorService.clickAdapterCommand(button.command)
    editorService.setActiveTool(button.id)
    return
  }
  if (button.tool === 'charge') {
    const options = (button.opts ?? {}) as { charge?: number; circle?: boolean; radical?: boolean }
    const charge = options.charge === -1 ? -1 : 1
    editorService.placeAtomTarget(button.id, (atomId) => {
      const current = editorService.atomProperties(atomId)
      const sameSign = current.charge === charge
      documentService.setAtomMark(atomId, {
        charge,
        radical: options.radical ? 2 : sameSign ? current.radical : 0,
        chargeCircle: options.circle === true,
      }, options.radical ? '设置自由基离子' : options.circle ? '设置带圈电荷' : '设置形式电荷')
    })
    return
  }
  if (button.tool === 'radical') {
    editorService.placeAtomTarget(button.id, (atomId) => {
      documentService.setAtomMark(atomId, { radical: 2 }, '设置自由基')
    })
    return
  }
  if (button.tool === 'lonePair') {
    editorService.placeAtomTarget(button.id, (atomId) => {
      documentService.setAtomMark(atomId, { lonePair: true }, '添加孤对电子')
    })
    return
  }
  if (button.tool) {
    const nativeTestId = button.tool === 'select' || button.tool === 'bond' ? undefined : button.testId
    editorService.selectTool(button.tool, button.opts, button.id, nativeTestId)
  }
}

export function registerToolCommands(): void {
  registerCommand({ id: 'draw.text', title: message('text'), menuPath: [], run: () => editorService.selectTool('text') })
  for (const group of toolGroups) {
    for (const button of group.buttons) {
      registerCommand({
        id: button.id,
        title: button.title,
        icon: button.icon,
        // 左、右、下栏已经常驻这些工具；完整菜单不再重复列出绘图动作（AC-031）。
        menuPath: [],
        run: () => runToolButton(button),
      })
    }
  }
}
