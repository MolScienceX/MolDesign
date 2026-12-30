import { afterEach, describe, expect, it, vi } from 'vitest'
import { initPlatform, getDocumentFiles, resetPlatformForTests } from '../../packages/core/src/platform'
import { pathReference } from '../../packages/core/src/platform/documents'
import { matchKeyboardCommand } from '../../packages/core/src/services/commands/keyboard'
import { createElectronPlatform } from '../../shells/electron/renderer/electronPlatform'
import { shortcutForCommand } from '../../shared/keymap'

afterEach(() => {
  vi.unstubAllGlobals()
  resetPlatformForTests()
})

const formats = [
  { name: 'MOLD', extensions: ['mold'] },
  { name: 'V3000', extensions: ['mol'] },
  { name: 'V2000', extensions: ['mol'] },
]

describe('Linux desktop', () => {
  it('keeps case and literal backslashes, but resolves dot components', async () => {
    const path = '/data/含\\反斜杠.mold'
    vi.stubGlobal('window', { desktopApi: { openFileDialog: () => ({ path, content: 'AA==' }) } })
    initPlatform(createElectronPlatform(false, 'linux'))
    const files = getDocumentFiles()
    expect(files.same(pathReference('/d/A.mold'), pathReference('/d/a.mold'))).toBe(false)
    expect(files.same(pathReference('/d/A.mold'), pathReference('/d/./x/../A.mold'))).toBe(true)
    expect(files.same(pathReference(path), pathReference(path.replace('\\', '/')))).toBe(false)
    expect((await files.open(formats))?.ref.displayName).toBe('含\\反斜杠.mold')
  })

  it('retains desktop commands and clipboard without Office or Windows updates', async () => {
    const api = { readTextClipboard: async () => 'CCO', updates: {} }
    vi.stubGlobal('window', { desktopApi: api })
    const platform = createElectronPlatform(false, 'linux')
    expect(platform.keyPlatform).toBe('linux')
    expect(platform.office).toBeUndefined()
    expect(platform.updates).toBeUndefined()
    expect(platform.capabilities).toMatchObject({ officeOle: false, imageCopy: true, windowControls: true })
    expect(await platform.clipboard.readKetClipboard()).toBe('')
    expect(await platform.clipboard.readTextClipboard()).toBe('CCO')
    expect(createElectronPlatform(false, 'windows').updates).toBe(api.updates)
    const ctrlC = { ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, code: 'KeyC' } as KeyboardEvent
    expect(matchKeyboardCommand(ctrlC, { platform: 'linux' })).toBe('edit.copy')
    expect(shortcutForCommand('edit.copyOffice', 'linux')).toBeNull()
    expect(shortcutForCommand('file.new', 'linux')).toBe('Ctrl+N')
    expect(shortcutForCommand('edit.copyOffice', 'windows')).toBe('Ctrl+C')
  })

  it('preserves the selected writer even for two formats with the same suffix', async () => {
    const saveFileDialog = vi.fn().mockResolvedValue({ path: '/data/a.mol', formatIndex: 0 })
    vi.stubGlobal('window', { desktopApi: { saveFileDialog } })
    const choose = vi.fn().mockResolvedValueOnce(2).mockResolvedValueOnce(null).mockResolvedValueOnce(9)
    const dialogs = createElectronPlatform(false, 'linux', choose).dialogs!
    expect(await dialogs.saveFileDialog('a.mold', formats)).toEqual({ path: '/data/a.mol', formatIndex: 2 })
    expect(saveFileDialog).toHaveBeenCalledWith('a.mol', [formats[2]])
    expect(await dialogs.saveFileDialog('a.mold', formats)).toBeNull()
    await expect(dialogs.saveFileDialog('a.mold', formats)).rejects.toThrow()
    expect(saveFileDialog).toHaveBeenCalledTimes(1)
    saveFileDialog.mockResolvedValueOnce(null)
    expect(await dialogs.saveFileDialog('a.mol', [formats[1]])).toBeNull()
    expect(choose).toHaveBeenCalledTimes(3)
  })
})
