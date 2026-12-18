import { describe, expect, it, vi } from 'vitest'
import { allCommands } from '../../packages/core/src/services/commands/commandRegistry'

vi.mock('../../packages/core/src/ketcher/editorService', () => ({
  editorService: { selection: () => ({ atoms: [0, 1] }), getOptions: () => ({}) },
}))
import { contextMenuGroups } from '../../packages/core/src/services/contextMenu/menuSchema'
import { initPlatform } from '../../packages/core/src/platform'
import { createElectronPlatform } from '../../shells/electron/renderer/electronPlatform'

describe('平台能力门控', () => {
  it('officeOle:false 时不提供 OLE 入口', () => {
    const platform = createElectronPlatform()
    initPlatform({ ...platform, capabilities: { ...platform.capabilities, officeOle: false } })
    expect(allCommands().map((command) => command.id)).not.toContain('edit.copyOffice')
    expect(allCommands().map((command) => command.id)).not.toContain('tools.insertWord')
    const copy = contextMenuGroups({ kind: 'atom', id: 0, inSelection: true }, false).flat(2)
    expect(copy.some((entry) => entry.id === 'office')).toBe(false)
  })

  it('officeStaticCopy:false 时不提供图片复制入口', () => {
    const platform = createElectronPlatform()
    initPlatform({ ...platform, capabilities: { ...platform.capabilities, officeStaticCopy: false } })
    expect(allCommands().map((command) => command.id)).not.toContain('edit.copyImage')
    const copy = contextMenuGroups({ kind: 'atom', id: 0, inSelection: true }, false).flat(2)
    expect(copy.some((entry) => entry.id === 'png')).toBe(false)
  })
})
