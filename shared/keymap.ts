export type KeyPlatform = 'windows' | 'linux' | 'macOS' | 'web'
export type KeyScope = 'global' | 'canvas' | 'system'

export interface KeyBinding {
  commandId: string
  windows: string | null
  linux: string | null
  macOS: string | null
  web: string | null
  scope: KeyScope
  textInput: boolean
  extraCodes?: string[]
}

function binding(
  commandId: string,
  windows: string | null,
  macOS: string | null,
  web: string | null,
  scope: KeyScope,
  textInput = false,
  extraCodes?: string[],
): KeyBinding {
  const linux = commandId === 'edit.copyOffice' || commandId === 'edit.copy' ? web : windows
  return { commandId, windows, linux, macOS, web, scope, textInput, ...(extraCodes ? { extraCodes } : {}) }
}

export const KEYMAP: KeyBinding[] = [
  binding('file.new', 'Ctrl+N', 'Meta+N', null, 'global', true),
  binding('file.open', 'Ctrl+O', 'Meta+O', 'Ctrl+O', 'global', true),
  binding('file.save', 'Ctrl+S', 'Meta+S', 'Ctrl+S', 'global', true),
  binding('file.saveAs', 'Ctrl+Shift+S', 'Meta+Shift+S', 'Ctrl+Shift+S', 'global', true),
  binding('file.close', 'Ctrl+W', 'Meta+W', null, 'global', true),
  binding('edit.undo', 'Ctrl+Z', 'Meta+Z', 'Ctrl+Z', 'canvas'),
  binding('edit.redo', 'Ctrl+Y', 'Meta+Y', 'Ctrl+Y', 'canvas'),
  binding('edit.redo', 'Ctrl+Shift+Z', 'Meta+Shift+Z', 'Ctrl+Shift+Z', 'canvas'),
  binding('edit.cut', 'Ctrl+X', 'Meta+X', 'Ctrl+X', 'canvas'),
  binding('edit.copyOffice', 'Ctrl+C', 'Meta+C', null, 'canvas'),
  binding('edit.copy', null, null, 'Ctrl+C', 'canvas'),
  binding('edit.paste', 'Ctrl+V', 'Meta+V', 'Ctrl+V', 'canvas'),
  binding('edit.selectAll', 'Ctrl+A', 'Meta+A', 'Ctrl+A', 'canvas'),
  binding('view.zoomIn', 'Ctrl+=', 'Meta+=', 'Ctrl+=', 'canvas', false, ['NumpadAdd']),
  binding('view.zoomOut', 'Ctrl+-', 'Meta+-', 'Ctrl+-', 'canvas', false, ['NumpadSubtract']),
  binding('view.zoomReset', 'Ctrl+0', 'Meta+0', 'Ctrl+0', 'canvas', false, ['Numpad0']),
  binding('view.fullscreen', 'F11', 'F11', null, 'global', true),
  binding('structure.check', 'Alt+S', 'Alt+S', 'Alt+S', 'canvas'),
  binding('structure.aromatize', 'Alt+A', 'Alt+A', 'Alt+A', 'canvas'),
  binding('structure.dearomatize', 'Ctrl+Alt+A', 'Meta+Alt+A', 'Ctrl+Alt+A', 'canvas'),
  binding('tools.settings', 'Ctrl+,', 'Meta+,', 'Ctrl+,', 'global'),
  binding('window.next', 'Ctrl+Tab', 'Meta+Tab', null, 'global'),
  binding('window.previous', 'Ctrl+Shift+Tab', 'Meta+Shift+Tab', null, 'global'),
  binding('window.minimize', 'Ctrl+M', 'Meta+M', null, 'global', true),
  binding('window.close', 'Alt+F4', null, null, 'system', true),
]

export function shortcutForCommand(commandId: string, platform: KeyPlatform): string | null {
  return KEYMAP.find((binding) => binding.commandId === commandId)?.[platform] ?? null
}

export function shortcutsForCommand(commandId: string, platform: KeyPlatform): string[] {
  const shortcuts = KEYMAP.filter((binding) => binding.commandId === commandId).map((binding) => binding[platform])
  return [...new Set(shortcuts.filter((shortcut): shortcut is string => shortcut !== null))]
}
