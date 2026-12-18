import { describe, expect, it, vi } from 'vitest'
import { setSessionLocale } from '../../shared/i18n'
import { subscribeShellEvent } from '../../packages/core/src/services/commands/shellEvents'
import { MENU_ACTION_COMMANDS, resolveMenuAction } from '../../shared/menuActions'
import { findCommand } from '../../packages/core/src/services/commands/commandRegistry'

describe('菜单动作 → 命令映射', () => {
  it.each([
    ['zh-CN', '基本属性'],
    ['en', 'Basic properties'],
  ] as const)('基本属性同步开窗，计算 CIP 入口已移除：%s', (locale, title) => {
    const listener = vi.fn()
    const unsubscribe = subscribeShellEvent('properties:open', listener)
    try {
      setSessionLocale(locale)
      const command = findCommand(resolveMenuAction('structure.compute'))!
      expect(command.id).toBe('structure.compute')
      expect(command.title).toBe(title)
      // AC-031：计算 CIP 不再有用户入口。
      expect(findCommand('structure.cip')).toBeUndefined()
      expect(command.run()).toBeUndefined()
      expect(listener).toHaveBeenCalledExactlyOnceWith(undefined)
    } finally {
      unsubscribe()
      setSessionLocale('zh-CN')
    }
  })

  it('每个登记的命令 ID 都在注册表中存在', () => {
    const missing = Object.entries(MENU_ACTION_COMMANDS)
      .filter(([, commandId]) => findCommand(commandId) === undefined)
      .map(([actionId, commandId]) => `${actionId}→${commandId}`)
    expect(missing).toEqual([])
  })

  it('未登记的动作 ID 原样透传，由调用方忽略', () => {
    expect(resolveMenuAction('edit.undo')).toBe('edit.undo')
    expect(resolveMenuAction('unknown-action')).toBe('unknown-action')
  })

  it('新增标签与窗口动作映射到既有命令', () => {
    expect(MENU_ACTION_COMMANDS).toMatchObject({
      'close-tab': 'file.close',
      'next-tab': 'window.next',
      'previous-tab': 'window.previous',
      minimize: 'window.minimize',
      fullscreen: 'view.fullscreen',
    })
  })

  it('分析菜单的核磁与检查结构、文本命令映射到统一命令 ID', () => {
    expect(MENU_ACTION_COMMANDS).toMatchObject({
      'nmr-h1': 'structure.nmrH1',
      'nmr-c13': 'structure.nmrC13',
      check: 'structure.check',
      'text-format': 'text.format',
      'text-bold': 'text.bold',
      'text-align-justify': 'text.alignJustify',
      'text-symbols': 'text.symbols',
      feedback: 'help.feedback',
    })
  })
})
