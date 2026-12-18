import { message } from '../../../../../shared/i18n'
import { documentService } from '../document/documentService'
import { editorService } from '../../ketcher/editorService'
import { HIGHLIGHT_COLORS } from '../../ketcher/editorAdapter'
import { getPlatform, type PlatformCapabilities } from '../../platform'
import type { HitResult } from './contextMenuService'

export interface MenuEntry {
  id: string
  title: string
  shortcut?: string
  enabled?: boolean
  color?: string
  requiredCapability?: keyof PlatformCapabilities
  children?: MenuEntry[]
}

const copyChildren: MenuEntry[] = [
  { id: 'copy', title: '复制（应用内）', shortcut: 'Ctrl+C' },
  { id: 'office', title: '复制到 Office', requiredCapability: 'officeOle' },
  { id: 'smiles', title: '复制为 SMILES' },
  { id: 'molV3000', title: '复制为 MOL V3000' },
  { id: 'molV2000', title: '复制为 MOL V2000' },
  { id: 'rxnV3000', title: '复制为 RXN V3000' },
  { id: 'cdxml', title: '复制为 CDXML' },
  { id: 'ket', title: '复制为 KET' },
  { id: 'png', title: '复制为图片（PNG）', requiredCapability: 'officeStaticCopy' },
]

const availableCopyChildren = () => copyChildren.filter((entry) => !entry.requiredCapability || getPlatform().capabilities[entry.requiredCapability] === true)

const highlightChildren = HIGHLIGHT_COLORS.map((color, index) => ({
  id: `highlight-${index}`,
  title: `高亮色 ${index + 1}`,
  color,
}))

const transformChildren: MenuEntry[] = [
  { id: 'flipH', title: '水平翻转' },
  { id: 'flipV', title: '垂直翻转' },
  { id: 'rotate', title: '旋转选区' },
  { id: 'layout', title: '结构式美化（清理选区）' },
  { id: 'aromatize', title: '芳香化' },
  { id: 'dearomatize', title: '去芳香化' },
]

const alignChildren: MenuEntry[] = [
  { id: 'alignLeft', title: '左对齐' },
  { id: 'alignCenter', title: '水平居中' },
  { id: 'alignRight', title: '右对齐' },
  { id: 'alignTop', title: '顶端对齐' },
  { id: 'alignMiddle', title: '垂直居中' },
  { id: 'alignBottom', title: '底端对齐' },
  { id: 'distributeHorizontal', title: '横向分布' },
  { id: 'distributeVertical', title: '纵向分布' },
]

const selectionGroups = (canPaste: boolean): MenuEntry[][] => [
  [
    { id: 'cut', title: '剪切', shortcut: 'Ctrl+X' },
    { id: 'copyChildren', title: '复制为', children: availableCopyChildren() },
    { id: 'paste', title: '粘贴', shortcut: 'Ctrl+V', enabled: canPaste },
  ],
  [
    { id: 'color', title: '颜色…' },
    { id: 'highlight', title: '高亮', children: highlightChildren },
    { id: 'saveTemplate', title: message('template.saveToLibrary') },
  ],
  [
    { id: 'transform', title: '变换', children: transformChildren },
    { id: 'align', title: '对齐', enabled: (editorService.selection().atoms?.length ?? 0) >= 2, children: alignChildren },
    { id: 'stereoFlags', title: '显示立体标志', shortcut: editorService.getOptions().showStereoFlags === true ? '✓' : '—' },
    { id: 'properties', title: message('structure.compute') },
  ],
  [{ id: 'delete', title: '删除', shortcut: 'Del' }],
]

export function contextMenuGroups(hit: HitResult, canPaste: boolean): MenuEntry[][] {
  if (hit.kind === 'atom') {
    return [[{ id: 'atomProps', title: '原子属性…' }], ...selectionGroups(canPaste)]
  }
  if (hit.kind === 'bond') {
    return [[{ id: 'bondProps', title: '键属性…' }], ...selectionGroups(canPaste)]
  }
  if (['text', 'simpleObject', 'image'].includes(hit.kind)) {
    return [
      hit.kind === 'text' ? [{ id: 'editText', title: '编辑文字…' }] : [],
      [{ id: 'copyChildren', title: '复制为', children: availableCopyChildren() }, { id: 'cut', title: '剪切', shortcut: 'Ctrl+X' }],
      [{ id: 'delete', title: '删除', shortcut: 'Del' }],
    ]
  }
  if (hit.kind === 'bracket') {
    return [
      [
        { id: 'rotateBracket90', title: '旋转 90°' },
        { id: 'rotateBracket180', title: '旋转 180°' },
        { id: 'rotateBracketCustom', title: '自定义角度…' },
      ],
      [{ id: 'deleteBracket', title: '删除', shortcut: 'Del' }],
    ]
  }
  if (hit.kind === 'blank') {
    return [
      [{ id: 'paste', title: '粘贴', shortcut: 'Ctrl+V', enabled: canPaste }, { id: 'import', title: '转化（SMILES / InChI）' }],
      [{ id: 'selectAll', title: '全选', shortcut: 'Ctrl+A' }],
      [
        { id: 'zoomIn', title: '放大', shortcut: 'Ctrl+=' },
        { id: 'zoomOut', title: '缩小', shortcut: 'Ctrl+-' },
        { id: 'zoomReset', title: '实际大小', shortcut: 'Ctrl+0' },
        { id: 'zoomFit', title: '全览画布' },
        { id: 'grid', title: '网格显示', shortcut: documentService.getState().grid ? '✓' : '—' },
        { id: 'valenceWarnings', title: '显示价态警告', shortcut: editorService.getOptions().showValenceWarnings !== false ? '✓' : '—' },
        { id: 'styles', title: '样式设计…' },
      ],
    ]
  }
  return selectionGroups(canPaste)
}
