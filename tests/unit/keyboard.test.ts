import { describe, expect, it } from 'vitest'
import { KEYMAP, shortcutForCommand, shortcutsForCommand } from '../../shared/keymap'
import { matchKeyboardCommand } from '../../packages/core/src/services/commands/keyboard'
import { findCommand } from '../../packages/core/src/services/commands/commandRegistry'

function event(code: string, options: { ctrlKey?: boolean; shiftKey?: boolean; altKey?: boolean; isComposing?: boolean; keyCode?: number } = {}): KeyboardEvent {
  return { code, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, isComposing: false, keyCode: 0, ...options } as KeyboardEvent
}

describe('统一键位表', () => {
  it('Windows 文件、标签、设置和窗口动作与负责人确认表一致', () => {
    const expected = {
      'file.new': 'Ctrl+N',
      'file.open': 'Ctrl+O',
      'file.save': 'Ctrl+S',
      'file.saveAs': 'Ctrl+Shift+S',
      'file.close': 'Ctrl+W',
      'window.next': 'Ctrl+Tab',
      'window.previous': 'Ctrl+Shift+Tab',
      'tools.settings': 'Ctrl+,',
      'structure.check': 'Alt+S',
      'window.minimize': 'Ctrl+M',
      'view.fullscreen': 'F11',
      'window.close': 'Alt+F4',
    }
    for (const [id, shortcut] of Object.entries(expected)) expect(shortcutForCommand(id, 'windows')).toBe(shortcut)
    expect(KEYMAP.every((binding) => binding.scope && binding.textInput !== undefined)).toBe(true)
    for (const id of new Set(KEYMAP.map((binding) => binding.commandId))) {
      expect(findCommand(id), `${id} 必须存在`).toBeDefined()
      expect(findCommand(id)?.shortcut, `${id} 的菜单与一览显示`).toBe(shortcutForCommand(id, 'windows') ?? undefined)
    }
    expect(findCommand('edit.redo')?.shortcuts).toEqual(['Ctrl+Y', 'Ctrl+Shift+Z'])
    expect(shortcutsForCommand('edit.redo', 'windows')).toEqual(['Ctrl+Y', 'Ctrl+Shift+Z'])
  })

  it('Web 不注册浏览器保留的标签、窗口和全屏键', () => {
    for (const id of ['file.new', 'file.close', 'window.next', 'window.previous', 'window.minimize', 'window.close', 'view.fullscreen']) {
      expect(shortcutForCommand(id, 'web')).toBeNull()
    }
    expect(shortcutForCommand('file.save', 'web')).toBe('Ctrl+S')
  })
})

describe('键盘命令匹配', () => {
  it('匹配关闭、切换、设置、检查、最小化和全屏', () => {
    const cases = [
      ['KeyW', { ctrlKey: true }, 'file.close'],
      ['Tab', { ctrlKey: true }, 'window.next'],
      ['Tab', { ctrlKey: true, shiftKey: true }, 'window.previous'],
      ['Comma', { ctrlKey: true }, 'tools.settings'],
      ['KeyS', { altKey: true }, 'structure.check'],
      ['KeyM', { ctrlKey: true }, 'window.minimize'],
      ['F11', {}, 'view.fullscreen'],
    ] as const
    for (const [code, options, command] of cases) {
      expect(matchKeyboardCommand(event(code, options), { platform: 'windows' })).toBe(command)
    }
    expect(matchKeyboardCommand(event('F4', { altKey: true }), { platform: 'windows' })).toBeNull()
  })

  it('文本框仅放行动作为文件操作的全局键，编辑键保持原生', () => {
    expect(matchKeyboardCommand(event('KeyS', { ctrlKey: true }), { platform: 'windows', textInput: true })).toBe('file.save')
    expect(matchKeyboardCommand(event('KeyZ', { ctrlKey: true }), { platform: 'windows', textInput: true })).toBeNull()
  })

  it('组字、模态和 Web 保留键不执行画布命令', () => {
    expect(matchKeyboardCommand(event('KeyS', { ctrlKey: true, isComposing: true }), { platform: 'windows' })).toBeNull()
    expect(matchKeyboardCommand(event('KeyS', { ctrlKey: true, keyCode: 229 }), { platform: 'windows' })).toBeNull()
    expect(matchKeyboardCommand(event('KeyZ', { ctrlKey: true }), { platform: 'windows', modal: true })).toBeNull()
    expect(matchKeyboardCommand(event('Tab', { ctrlKey: true }), { platform: 'web' })).toBeNull()
  })

  it('保留小键盘缩放键', () => {
    expect(matchKeyboardCommand(event('NumpadAdd', { ctrlKey: true }), { platform: 'windows' })).toBe('view.zoomIn')
    expect(matchKeyboardCommand(event('NumpadSubtract', { ctrlKey: true }), { platform: 'windows' })).toBe('view.zoomOut')
    expect(matchKeyboardCommand(event('Numpad0', { ctrlKey: true }), { platform: 'windows' })).toBe('view.zoomReset')
  })
})
