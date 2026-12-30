import type { Mode } from '../../../shared/officialState'
import { packageReason } from '../../../shared/packageReason'
import { message, sessionLocale } from '../../../shared/i18n'
import {
  BrowserWindow,
  Menu,
  type BaseWindow,
  type MenuItemConstructorOptions,
} from 'electron'

type MenuAction =
  | 'new'
  | 'open'
  | 'save'
  | 'save-as'
  | 'save-all-and-close'
  | 'close-tab'
  | 'next-tab'
  | 'previous-tab'
  | 'minimize'
  | 'fullscreen'
  | 'recent-clear'
  | 'undo'
  | 'redo'
  | 'cut'
  | 'select-all'
  | 'layout'
  | 'check'
  | 'structure.compute'
  | 'perspective'
  | 'nmr-h1'
  | 'nmr-c13'
  | 'text-format'
  | 'text-bold'
  | 'text-italic'
  | 'text-underline'
  | 'text-superscript'
  | 'text-subscript'
  | 'text-align-left'
  | 'text-align-center'
  | 'text-align-right'
  | 'text-align-justify'
  | 'text-symbols'
  | 'aromatize'
  | 'dearomatize'
  | 'settings'
  | 'zoom-in'
  | 'zoom-out'
  | 'zoom-reset'
  | 'office-copy'
  | 'office-paste'
  | 'office-insert-word'
  | 'office-insert-powerpoint'
  | 'template-plugins'
  | 'official-nmr'
  | 'feedback'
  | 'about'

function sendToWindow(
  window: BaseWindow | undefined,
  channel: 'menu:action' | 'file:open-with',
  value: string,
): void {
  if (window instanceof BrowserWindow && !window.isDestroyed()) {
    window.webContents.send(channel, value)
  }
}

function menuActionItem(
  action: MenuAction,
  label: string,
  accelerator?: string,
): MenuItemConstructorOptions {
  return {
    id: action,
    label,
    accelerator,
    // 命令键只在渲染层注册；菜单保留显示文字和点击回调。
    ...(accelerator ? { registerAccelerator: false } : {}),
    click: (_menuItem, window) => {
      sendToWindow(window, 'menu:action', action)
    },
  }
}

function recentFilesSubmenu(recentFiles: readonly string[]): MenuItemConstructorOptions[] {
  if (recentFiles.length === 0) {
    return [{ label: message('shell.noRecent'), enabled: false }]
  }

  return [
    ...recentFiles.map((filePath): MenuItemConstructorOptions => ({
      label: filePath,
      click: (_menuItem, window) => {
        sendToWindow(window, 'file:open-with', filePath)
      },
    })),
    { type: 'separator' },
    menuActionItem('recent-clear', message('file.recentClear')),
  ]
}

let nmrMode: Mode | 'checking' | 'unavailable' = 'checking'

function nmrItem(id: 'nmr-h1' | 'nmr-c13') {
  const name = message(id === 'nmr-h1' ? 'structure.nmrH1' : 'structure.nmrC13')
  const enabled = nmrMode === 'enabled'
  const reason = packageReason(nmrMode, sessionLocale() === 'en')
  return { ...menuActionItem(id, reason ? name + ' · ' + reason : name), enabled }
}

export function setNmrMenuMode(mode: typeof nmrMode) {
  if (mode === nmrMode) return
  nmrMode = mode
  const menu = Menu.getApplicationMenu?.()
  for (const id of ['nmr-h1', 'nmr-c13'] as const) {
    const item = menu?.getMenuItemById(id)
    if (!item) continue
    const next = nmrItem(id)
    item.enabled = next.enabled
    item.label = next.label!
  }
}

export function installApplicationMenu(recentFiles: readonly string[] = []): void {
  const template: MenuItemConstructorOptions[] = [
    {
      label: message('menu.file'),
      submenu: [
        menuActionItem('new', message('file.new'), 'CmdOrCtrl+N'),
        menuActionItem('open', message('file.open'), 'CmdOrCtrl+O'),
        { label: message('shell.recent'), submenu: recentFilesSubmenu(recentFiles) },
        menuActionItem('save', message('file.save'), 'CmdOrCtrl+S'),
        menuActionItem('save-as', message('file.saveAs'), 'CmdOrCtrl+Shift+S'),
        menuActionItem('close-tab', message('file.close'), 'CmdOrCtrl+W'),
        { type: 'separator' },
        { label: message('shell.quit'), role: 'quit', accelerator: 'CmdOrCtrl+Q' },
      ],
    },
    {
      label: message('menu.edit'),
      submenu: [
        menuActionItem('undo', message('edit.undo'), 'CmdOrCtrl+Z'),
        menuActionItem('redo', message('edit.redo'), 'CmdOrCtrl+Y'),
        { type: 'separator' },
        menuActionItem('cut', message('edit.cut'), 'CmdOrCtrl+X'),
        menuActionItem('office-copy', message('group.copy'), 'CmdOrCtrl+C'),
        menuActionItem('office-paste', message('edit.paste'), 'CmdOrCtrl+V'),
        { type: 'separator' },
        menuActionItem('select-all', message('edit.selectAll'), 'CmdOrCtrl+A'),
      ],
    },
    {
      label: message('menu.structure'),
      submenu: [
        menuActionItem('layout', message('structure.layout')),
        menuActionItem('perspective', message('structure.3d')),
        menuActionItem('aromatize', message('structure.aromatize'), 'Alt+A'),
        menuActionItem('dearomatize', message('structure.dearomatize'), 'Ctrl+Alt+A'),
      ],
    },
    {
      label: message('menu.analysis'),
      submenu: [
        menuActionItem('structure.compute', message('structure.compute')),
        {
          label: message('group.nmr'),
          submenu: [
            nmrItem('nmr-h1'),
            nmrItem('nmr-c13'),
          ],
        },
        menuActionItem('check', message('structure.check'), 'Alt+S'),
      ],
    },
    {
      label: message('menu.text'),
      submenu: [
        menuActionItem('text-format', message('text.format')),
        { type: 'separator' },
        menuActionItem('text-bold', message('text.bold')),
        menuActionItem('text-italic', message('text.italic')),
        menuActionItem('text-underline', message('text.underline')),
        menuActionItem('text-superscript', message('text.superscript')),
        menuActionItem('text-subscript', message('text.subscript')),
        { type: 'separator' },
        menuActionItem('text-align-left', message('text.alignLeft')),
        menuActionItem('text-align-center', message('text.alignCenter')),
        menuActionItem('text-align-right', message('text.alignRight')),
        menuActionItem('text-align-justify', message('text.alignJustify')),
        { type: 'separator' },
        menuActionItem('text-symbols', message('text.symbols')),
      ],
    },
    {
      label: message('menu.tools'),
      submenu: [
        menuActionItem('settings', message('shell.drawingSettings'), 'CmdOrCtrl+,'),
        ...(process.platform === 'win32' ? [{ type: 'separator' as const }, {
          label: message('group.package'),
          submenu: [
            menuActionItem('office-insert-word', message('shell.word')),
            menuActionItem('office-insert-powerpoint', message('shell.ppt')),
          ],
        }] : []),
      ],
    },
    {
      label: message('menu.plugins'),
      submenu: [
        menuActionItem('template-plugins', message('tools.templatePlugins')),
        { label: message('plugins.management'), enabled: false },
        menuActionItem('official-nmr', 'MolSpect-NMR-offline'),
      ],
    },
    {
      label: message('menu.view'),
      submenu: [
        { label: message('shell.devTools'), role: 'toggleDevTools' },
        { type: 'separator' },
        menuActionItem('zoom-reset', message('view.zoomReset'), 'CmdOrCtrl+0'),
        menuActionItem('zoom-in', message('view.zoomIn'), 'CmdOrCtrl+='),
        menuActionItem('zoom-out', message('view.zoomOut'), 'CmdOrCtrl+-'),
        { type: 'separator' },
        menuActionItem('fullscreen', message('shell.fullscreen'), 'F11'),
      ],
    },
    {
      label: message('menu.window'),
      submenu: [
        menuActionItem('next-tab', message('window.next'), 'CmdOrCtrl+Tab'),
        menuActionItem('previous-tab', message('window.previous'), 'CmdOrCtrl+Shift+Tab'),
        menuActionItem('minimize', message('shell.minimize'), 'CmdOrCtrl+M'),
        { label: message('shell.close'), role: 'close', accelerator: 'Alt+F4' },
      ],
    },
    {
      label: message('menu.help'),
      submenu: [
        menuActionItem('feedback', message('help.feedback')),
        { type: 'separator' },
        menuActionItem('about', message('shell.about')),
      ],
    },
  ]

  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}
