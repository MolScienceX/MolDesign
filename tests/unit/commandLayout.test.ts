import { describe, expect, it } from 'vitest'
import { DEFAULT_COMMAND_LAYOUT, moveCommand, normalizeCommandLayout, pinCommand, unpinCommand } from '../../shared/commandLayout'

describe('命令栏布局偏好', () => {
  it('旧偏好使用默认顺序，去重时保留暂不可用 ID', () => {
    expect(normalizeCommandLayout(undefined)).toEqual(DEFAULT_COMMAND_LAYOUT)
    expect(normalizeCommandLayout(['future.command', 'future.command', 7, 'structure.compute']))
      .toEqual(['future.command', 'structure.compute'])
  })

  it('支持插入固定、取消固定、左右移动和边界保持', () => {
    const pinned = pinCommand([...DEFAULT_COMMAND_LAYOUT], 'tools.templates', 'structure.layout')
    expect(pinned.indexOf('tools.templates')).toBe(pinned.indexOf('structure.layout') - 1)
    expect(pinCommand(pinned, 'tools.templates', 'help.feedback').filter((id) => id === 'tools.templates')).toHaveLength(1)
    expect(pinCommand(pinned, 'tools.templates', 'tools.templates')).toBe(pinned)
    expect(pinCommand(pinned, 'tools.templates', 'missing.target')).toBe(pinned)
    const moved = moveCommand(pinned, 'tools.templates', 1)
    expect(moved.indexOf('tools.templates')).toBe(pinned.indexOf('tools.templates') + 1)
    expect(moveCommand(moved, 'file.import', -1)).toEqual(moved)
    expect(unpinCommand(moved, 'tools.templates')).not.toContain('tools.templates')
  })
})
