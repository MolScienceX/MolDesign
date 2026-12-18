import { message } from '../../../../../shared/i18n'
import { arrangeDocument } from '../document/documentArrangement'
import { functionalGroupTemplates } from '../../../../../shared/functionalGroups'
import { templateService } from '../template/templateService'
import { applyReactionMapping, startReactionMappingTool } from '../document/reactionMapping'
import { documentService } from '../document/documentService'
import { getPlatform, type PlatformCapabilities } from '../../platform'
import { editorService } from '../../ketcher/editorService'
import { emitShellEvent } from './shellEvents'
import { runStructureCheck } from '../check/structureCheckService'
import { officeService } from '../office/officeService'
import { aboutService } from '../aboutService'
import { SupportedFormat } from '../../ketcher'
import { KEYMAP, shortcutForCommand, shortcutsForCommand } from '../../../../../shared/keymap'

export interface Command {
  id: string
  title: string
  shortcut?: string
  shortcuts?: string[]
  icon?: string
  menuPath: string[]
  menuTitleKey?: string
  toolbarZone?: 1 | 2 | 3
  toolbarGroup?: string
  requiredCapability?: keyof PlatformCapabilities
  available?: () => boolean
  enabled?: () => boolean
  run: () => unknown | Promise<unknown>
}

export function commandAvailable(command: Command): boolean {
  return (!command.requiredCapability || getPlatform().capabilities[command.requiredCapability] === true) && (command.available?.() ?? true)
}

const registry = new Map<string, Command>()

export function registerCommand(command: Command): void {
  const hasKeyBinding = KEYMAP.some((binding) => binding.commandId === command.id)
  const commandKeyPlatform = () => {
    const platform = getPlatform()
    return platform.capabilities.windowControls
      ? (typeof navigator !== 'undefined' && /Mac/.test(navigator.userAgent) ? 'macOS' : 'windows')
      : 'web'
  }
  registry.set(command.id, {
    ...command,
    get shortcut() {
      if (!hasKeyBinding) return command.shortcut
      const keyPlatform = commandKeyPlatform()
      return shortcutForCommand(command.id, keyPlatform) ?? undefined
    },
    get shortcuts() {
      if (!hasKeyBinding) return command.shortcut ? [command.shortcut] : undefined
      const keyPlatform = commandKeyPlatform()
      const shortcuts = shortcutsForCommand(command.id, keyPlatform)
      return shortcuts.length > 0 ? shortcuts : undefined
    },
    get title() { return message(command.id, command.title) },
  })
}

export function commandById(id: string): Command {
  const command = registry.get(id)
  if (!command) throw new Error(`未注册的命令：${id}`)
  return command
}

/** 安全查找：菜单/快捷键收到未知 ID 时返回 undefined，由调用方忽略而不是抛错。 */
export function findCommand(id: string): Command | undefined {
  return registry.get(id)
}

export function allCommands(): Command[] {
  return [...registry.values()].filter(commandAvailable)
}

export function commandsForZone(zone: 1 | 2 | 3): Command[] {
  return allCommands().filter((command) => command.toolbarZone === zone).sort((a, b) => Number(b.toolbarGroup === 'group.arrange') - Number(a.toolbarGroup === 'group.arrange'))
}

/** 完整菜单一级分组的显示顺序；未列出的分组排在后面。 */
const MENU_GROUP_ORDER = ['menu.file', 'menu.edit', 'menu.view', 'menu.structure', 'menu.analysis', 'menu.text', 'menu.tools', 'menu.plugins', 'menu.window', 'menu.help']

export function menuGroups(): Array<{ id: string; title: string; commands: Command[] }> {
  const groups = new Map<string, Command[]>()
  for (const command of allCommands()) {
    // 左、右、下栏的绘图工具不再作为菜单项重复出现，省略 menuPath 即不进入完整菜单。
    const group = command.menuPath[0]
    if (!group) continue
    groups.set(group, [...(groups.get(group) ?? []), command])
  }
  const rank = (id: string) => {
    const index = MENU_GROUP_ORDER.indexOf(id)
    return index < 0 ? MENU_GROUP_ORDER.length : index
  }
  return [...groups].sort(([left], [right]) => rank(left) - rank(right)).map(([id, commands]) => ({ id, title: message(id), commands }))
}

function action(id: string, title: string, menuPath: string[], run: Command['run'], options: Partial<Command> = {}): void {
  registerCommand({ id, title, menuPath, run, ...options })
}

action('file.new', '新建', ['menu.file'], () => documentService.createDocumentTab(), { shortcut: 'Ctrl+N', icon: 'plus' })
action('file.open', '打开', ['menu.file'], () => documentService.openDocument(), { shortcut: 'Ctrl+O', icon: 'open' })
action('file.import', '转化', ['menu.file'], () => emitShellEvent('import:open'), { toolbarZone: 1, icon: 'convert' })
action('file.save', '保存', ['menu.file'], () => documentService.save(), { shortcut: 'Ctrl+S', toolbarZone: 1, icon: 'save' })
action('file.saveAs', '另存为', ['menu.file'], () => documentService.saveAs(), { shortcut: 'Ctrl+Shift+S', toolbarZone: 1, toolbarGroup: 'file.save' })
action('file.share', '分享文档', ['menu.file'], () => documentService.share(), { available: () => !!getPlatform().documents?.share })
action('file.recentClear', '清空最近文件', ['menu.file'], () => documentService.clearRecentFiles())
action('file.export.plainMold', '导出纯二维副本', ['menu.file', 'group.export'], () => documentService.exportPlainMold(), { enabled: () => documentService.hasPluginData() })
action('file.removePluginData', '移除本文件的插件数据', ['menu.file'], () => documentService.removePluginData(), { enabled: () => documentService.hasPluginData() })
for (const [id, title, format] of [
  ['mol-v3000', '导出 MOL V3000', 'mol-v3000'],
  ['mol-v2000', '导出 MOL V2000', 'mol-v2000'],
  ['rxn', '导出 RXN', 'rxn'],
  ['sdf', '导出 SDF', 'sdf'],
  ['smiles', '导出 SMILES', 'smiles'],
  ['cdxml', '导出 CDXML', 'cdxml'],
  ['cdx', '导出 CDX', 'cdx'],
] as const) {
  action(`file.export.${id}`, title, ['menu.file', 'group.export'], () => documentService.export(format))
}
action('file.export.svg', '导出图片 SVG', ['menu.file', 'group.export'], async () => {
  const { exportCanvasSvg } = await import('../export/exportService')
  return exportCanvasSvg()
})
action('file.export.png', '导出图片 PNG', ['menu.file', 'group.export'], async () => {
  const { exportCanvasPng } = await import('../export/exportService')
  return exportCanvasPng()
})
action('file.close', '关闭标签页', ['menu.file'], () => documentService.closeActiveDocument(), { shortcut: 'Ctrl+W' })

action('edit.undo', '撤销', ['menu.edit'], () => documentService.undo(), { shortcut: 'Ctrl+Z', toolbarZone: 1, icon: 'undo' })
action('edit.redo', '重做', ['menu.edit'], () => documentService.redo(), { shortcut: 'Ctrl+Y', toolbarZone: 1, icon: 'redo' })
action('edit.cut', '剪切', ['menu.edit'], () => officeService.cutSelection(), { shortcut: 'Ctrl+X', toolbarZone: 1, icon: 'cut' })
action('edit.copy', '应用内复制', ['menu.edit', 'group.copyAs'], () => officeService.copyInternal(), { toolbarZone: 1, icon: 'copy', toolbarGroup: 'group.copy', menuTitleKey: 'group.copy' })
action('edit.copyOffice', '复制到 Office', ['menu.edit', 'group.copy'], () => officeService.copyToOffice(), {
  shortcut: 'Ctrl+C', toolbarZone: 1, toolbarGroup: 'group.copy', menuTitleKey: 'group.copy', requiredCapability: 'officeOle',
})
action('edit.copySmiles', '复制为 SMILES', ['menu.edit', 'group.copy'], () =>
  officeService.copySelectionText((ket) => editorService.formatKet(ket, SupportedFormat.smiles), 'smiles'), { toolbarZone: 1, toolbarGroup: 'group.copy' })
action('edit.copyImage', '复制为图片', ['menu.edit', 'group.copy'], () => officeService.copyImage(), { toolbarZone: 1, toolbarGroup: 'group.copy', requiredCapability: 'officeStaticCopy' })
action('edit.copyCanvas', '复制整张画布', ['menu.edit', 'group.copyCanvas'], () => officeService.copyCanvas(), { toolbarZone: 1, toolbarGroup: 'group.copy' })
action('edit.paste', '粘贴', ['menu.edit'], () => officeService.paste(), { shortcut: 'Ctrl+V', toolbarZone: 1, icon: 'paste' })
action('edit.selectAll', '全选', ['menu.edit'], () => editorService.selectAll(), { shortcut: 'Ctrl+A' })
action('edit.clear', '清空画布', ['menu.edit'], () => documentService.clearCanvas())
action('edit.flipH', '水平翻转', ['menu.edit'], () => editorService.flipSelection('horizontal'))
action('edit.flipV', '垂直翻转', ['menu.edit'], () => editorService.flipSelection('vertical'))
action('edit.rotate', '旋转', ['menu.edit'], () => editorService.rotateSelection())

action('view.zoomIn', '放大', ['menu.view'], () => editorService.zoomIn(), { shortcut: 'Ctrl+=', icon: '＋' })
action('view.zoomOut', '缩小', ['menu.view'], () => editorService.zoomOut(), { shortcut: 'Ctrl+-', icon: '−' })
action('view.zoomReset', '实际大小', ['menu.view'], () => editorService.zoomReset(), { shortcut: 'Ctrl+0' })
action('view.zoomFit', '全览画布', ['menu.view'], () => editorService.zoomToFit(), { icon: '⛶' })
action('view.grid', '网格显示', ['menu.view'], () => emitShellEvent('grid:toggle'), { icon: '▦' })
action('view.fullscreen', '全屏', ['menu.view'], async () => {
  if (getPlatform().capabilities.windowControls) return getPlatform().window.windowControl('fullscreen')
  if (document.fullscreenElement) await document.exitFullscreen()
  else await document.documentElement.requestFullscreen()
}, { shortcut: 'F11' })

action('structure.layout', '结构式美化', ['menu.structure'], () => editorService.layout(), { toolbarZone: 3, icon: 'layout' })
for (const [id, title, icon, mode] of [
  ['alignLeft', '左对齐', 'align-left', 'left'],
  ['alignCenter', '水平居中', 'align-center', 'center'],
  ['alignRight', '右对齐', 'align-right', 'right'],
  ['alignTop', '顶端对齐', 'align-top', 'top'],
  ['alignMiddle', '垂直居中', 'align-middle', 'middle'],
  ['alignBottom', '底端对齐', 'align-bottom', 'bottom'],
] as const) {
  action(`arrange.${id}`, title, ['menu.structure', 'group.arrange'], () => arrangeDocument({ align: mode }), { toolbarZone: 3, icon, toolbarGroup: 'group.arrange' })
}
for (const [id, title, icon, direction] of [
  ['distributeHorizontal', '横向分布', 'distribute-horizontal', 'horizontal'],
  ['distributeVertical', '纵向分布', 'distribute-vertical', 'vertical'],
] as const) {
  action(`arrange.${id}`, title, ['menu.structure', 'group.arrange'], () => arrangeDocument({ distribute: direction }), { toolbarZone: 3, icon, toolbarGroup: 'group.arrange' })
}
action('structure.aromatize', '芳香化', ['menu.structure'], async () => {
  const result = await editorService.toggleAromatize()
  if (result) emitShellEvent('document:notice', {
    message: message(result === 'unchanged' ? 'shell.noAromaticChange' : 'shell.aromaticChangeFailed'),
  })
}, { shortcut: 'Alt+A', toolbarZone: 3, icon: 'arom' })
action('structure.dearomatize', '去芳香化', ['menu.structure'], () => editorService.dearomatize(), { shortcut: 'Ctrl+Alt+A', icon: 'dearom' })
action('structure.explicitHydrogen', '显式氢增删', ['menu.structure'], () => editorService.clickAdapterCommand('Add/Remove explicit hydrogens button'))
action('structure.stereoFlags', '立体标志显示开关', ['menu.structure'], () => {
  const current = editorService.getOptions().showStereoFlags === true
  editorService.applyOptions({ showStereoFlags: !current })
})
action('structure.3d', '结构透视', ['menu.structure'], () => {
  emitShellEvent('perspective:open')
}, { toolbarZone: 3, icon: '3d' })
for (const template of functionalGroupTemplates) {
  action(`groups.${template.id.replace('group-', '')}`, template.name, ['menu.structure', 'group.functionalGroups'], () => templateService.select(template))
}
action('groups.ungroup', '解组', ['menu.structure', 'group.functionalGroups'], () => editorService.ungroupFunctionalGroup())
action('reaction.mapManual', '手动映射', ['menu.structure', 'group.reaction'], () => startReactionMappingTool('reactionmap'))
action('reaction.unmap', '取消映射', ['menu.structure', 'group.reaction'], () => startReactionMappingTool('reactionunmap'))
action('reaction.automap', '自动映射', ['menu.structure', 'group.reaction'], () => applyReactionMapping('keep'))
action('reaction.clearMappings', '清除全部映射', ['menu.structure', 'group.reaction'], () => applyReactionMapping('clear'))
action('structure.color', '颜色', ['menu.structure'], () => emitShellEvent('color:open'), { toolbarZone: 2, icon: 'color' })

// 一级「分析」：只放读结构、不直接改图的操作。
action('structure.compute', '基本属性', ['menu.analysis'], () => {
  emitShellEvent('properties:open')
}, { toolbarZone: 3, icon: 'compute' })
for (const [id, title, nucleus] of [['nmrH1', '¹H 预测', '1H'], ['nmrC13', '¹³C 预测', '13C']] as const) {
  action(`structure.${id}`, title, ['menu.analysis', 'group.nmr'], () => {
    // 只负责开窗；载入 6–33 MB 本地谱库与计算由 NmrDialogHost 接管，避免命令层卡住主线程。
    emitShellEvent('nmr:open', { nucleus })
  }, { toolbarZone: 3, icon: 'nmr-spectrum', toolbarGroup: 'group.nmr' })
}
action('structure.check', '检查结构', ['menu.analysis'], async () => {
  emitShellEvent('check:open', await runStructureCheck())
}, { shortcut: 'Alt+S', toolbarZone: 3, icon: 'check' })

// 一级「插件管理」：本批只预留通用插件入口，安装服务在后续版本提供；本地模板插件仍走已有命令。
registerCommand({
  id: 'plugins.general',
  title: '通用插件（预留）',
  menuPath: ['menu.plugins'],
  enabled: () => false,
  run: () => undefined,
})
action('tools.templatePlugins', '插件管理', ['menu.plugins'], () => emitShellEvent('template-plugins:open'), {
  icon: 'template-lib', available: () => Boolean(getPlatform().templatePlugins),
})

action('text.format', '字体与排列', ['menu.text'], () => emitShellEvent('text:format:open'))

/** 文字格式命令的目标检查：行内编辑器打开，或恰好只选中一个文字对象。 */
function textTargetAvailable(): boolean {
  if (typeof document === 'undefined') return false
  if (document.querySelector('.inline-text-editor [contenteditable="true"], .atom-label-editor [contenteditable="true"]')) return true
  try {
    const selection = editorService.selection()
    const textIds = selection.texts ?? []
    if (textIds.length !== 1) return false
    return !Object.entries(selection).some(([key, ids]) => key !== 'texts' && Array.isArray(ids) && ids.length > 0)
  } catch {
    return false
  }
}

function runTextFormat(command: Parameters<typeof editorService.formatText>[0]): void {
  if (!textTargetAvailable()) {
    emitShellEvent('document:notice', { message: message('shell.editTextFirst') })
    return
  }
  editorService.formatText(command)
}

for (const [id, title, command] of [
  ['bold', '加粗', 'bold'],
  ['italic', '斜体', 'italic'],
  ['underline', '下划线', 'underline'],
  ['subscript', '下标', 'subscript'],
  ['superscript', '上标', 'superscript'],
  ['alignLeft', '左对齐', 'justifyLeft'],
  ['alignCenter', '居中', 'justifyCenter'],
  ['alignRight', '右对齐', 'justifyRight'],
  ['alignJustify', '两端对齐', 'justifyFull'],
] as const) {
  action(`text.${id}`, title, ['menu.text'], () => runTextFormat(command), { enabled: textTargetAvailable })
}
action('text.symbols', '符号', ['menu.text'], () => {
  if (!document.querySelector('.inline-text-editor [contenteditable="true"]')) {
    emitShellEvent('document:notice', { message: message('shell.editTextFirst') })
    return
  }
  emitShellEvent('symbols:toggle')
}, { enabled: () => typeof document !== 'undefined' && Boolean(document.querySelector('.inline-text-editor [contenteditable="true"]')) })

action('tools.settings', '设置', ['menu.tools'], () => emitShellEvent('settings:open'), { shortcut: 'Ctrl+,', icon: 'settings' })
action('tools.styles', '样式', ['menu.tools'], () => emitShellEvent('settings:open', { page: 'style' }), { toolbarZone: 2, icon: 'styles' })
action('tools.presets', '预设', ['menu.tools'], () => emitShellEvent('settings:open', { page: 'presets' }))
action('help.feedback', '反馈', ['menu.help'], () => emitShellEvent('feedback:open'), { toolbarZone: 3, icon: 'feedback' })
action('tools.insertWord', '旧版 Office 兼容（Package，Word）', ['menu.tools', 'group.package'], () => officeService.insertOffice('word'), { requiredCapability: 'officeOle' })
action('tools.insertPowerpoint', '旧版 Office 兼容（Package，PowerPoint）', ['menu.tools', 'group.package'], () => officeService.insertOffice('powerpoint'), { requiredCapability: 'officeOle' })
action('tools.shortcuts', '快捷键一览', ['menu.help'], () => emitShellEvent('shortcuts:open'))
action('tools.about', '关于 MolDesign', ['menu.help'], () => aboutService.open())
action('tools.templates', '模板库', ['menu.tools'], () => emitShellEvent('templates:open'))
action('tools.periodic', '元素周期表', ['menu.tools'], () => {
  document.querySelector<HTMLButtonElement>('[data-testid="mold-period-table"]')?.click()
})
action('window.next', '下一个标签', ['menu.window'], () => documentService.activateAdjacentDocument(1), { shortcut: 'Ctrl+Tab' })
action('window.previous', '上一个标签', ['menu.window'], () => documentService.activateAdjacentDocument(-1), { shortcut: 'Ctrl+Shift+Tab' })
action('window.minimize', '最小化', ['menu.window'], () => getPlatform().window.windowControl('minimize'), { requiredCapability: 'windowControls' })
action('window.close', '关闭窗口', ['menu.window'], () => getPlatform().window.windowControl('close'), { requiredCapability: 'windowControls' })
action('file.saveAllAndClose', '保存全部并关闭', ['menu.window'], async () => {
  let saved = false
  try {
    saved = await documentService.saveAllAndClose()
  } finally {
    if (!saved) await getPlatform().updates?.reportDocuments('not-saved').catch(() => undefined)
  }
  if (saved) await getPlatform().window.windowControl('close')
  else emitShellEvent('document:notice', { message: message('window.saveAllIncomplete') })
  return saved
})
