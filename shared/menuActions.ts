/**
 * 原生菜单动作 ID → 统一命令注册表 ID。
 *
 * 主进程菜单（shells/electron/main/menu.ts）与浏览器壳的快捷键都只发送"动作 ID"，
 * 由平台适配层在这里翻译成命令 ID；因此渲染层只看到一种标识，不再维护第二张映射表。
 * 新增菜单项时：先登记命令，再在本表补一行；未登记的 ID 会原样透传并被忽略。
 */
export const MENU_ACTION_COMMANDS: Record<string, string> = {
  new: 'file.new',
  open: 'file.open',
  save: 'file.save',
  'save-as': 'file.saveAs',
  'save-all-and-close': 'file.saveAllAndClose',
  'close-tab': 'file.close',
  'next-tab': 'window.next',
  'previous-tab': 'window.previous',
  minimize: 'window.minimize',
  fullscreen: 'view.fullscreen',
  'recent-clear': 'file.recentClear',
  undo: 'edit.undo',
  redo: 'edit.redo',
  cut: 'edit.cut',
  copy: 'edit.copyOffice',
  'office-copy': 'edit.copyOffice',
  'office-paste': 'edit.paste',
  paste: 'edit.paste',
  'select-all': 'edit.selectAll',
  layout: 'structure.layout',
  check: 'structure.check',
  perspective: 'structure.3d',
  'nmr-h1': 'structure.nmrH1',
  'nmr-c13': 'structure.nmrC13',
  'text-format': 'text.format',
  'text-bold': 'text.bold',
  'text-italic': 'text.italic',
  'text-underline': 'text.underline',
  'text-superscript': 'text.superscript',
  'text-subscript': 'text.subscript',
  'text-align-left': 'text.alignLeft',
  'text-align-center': 'text.alignCenter',
  'text-align-right': 'text.alignRight',
  'text-align-justify': 'text.alignJustify',
  'text-symbols': 'text.symbols',
  aromatize: 'structure.aromatize',
  dearomatize: 'structure.dearomatize',
  settings: 'tools.settings',
  'zoom-in': 'view.zoomIn',
  'zoom-out': 'view.zoomOut',
  'zoom-reset': 'view.zoomReset',
  'office-insert-word': 'tools.insertWord',
  'office-insert-powerpoint': 'tools.insertPowerpoint',
  'official-nmr': 'plugins.officialNmr',
  'template-plugins': 'tools.templatePlugins',
  feedback: 'help.feedback',
  about: 'tools.about',
}

export function resolveMenuAction(actionId: string): string {
  return MENU_ACTION_COMMANDS[actionId] ?? actionId
}
