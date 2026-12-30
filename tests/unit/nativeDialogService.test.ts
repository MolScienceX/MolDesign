import { afterEach, describe, expect, it, vi } from 'vitest'
import { dialog, type BaseWindow } from 'electron'

const mocks = vi.hoisted(() => ({
  runOfficeProcess: vi.fn(),
}))

vi.mock('electron', () => ({
  dialog: {
    showSaveDialog: vi.fn(),
  },
}))

vi.mock('../../shells/electron/main/officeService', () => ({
  officeResourcePath: (fileName: string) => fileName,
  runOfficeProcess: mocks.runOfficeProcess,
}))

import { showSaveFileDialog } from '../../shells/electron/main/nativeDialogService'

afterEach(() => {
  vi.unstubAllEnvs()
  mocks.runOfficeProcess.mockReset()
})

describe.skipIf(process.platform !== 'win32')('showSaveFileDialog', () => {
  it('serializes Electron filters using the native helper contract', async () => {
    vi.stubEnv('VITEST', '')
    mocks.runOfficeProcess.mockResolvedValue(
      JSON.stringify({ canceled: false, filePath: 'D:\\benzene.mol', filterIndex: 2 }),
    )

    const result = await showSaveFileDialog(null, 'benzene.mol', [
      { name: 'MOL V3000 文件', extensions: ['mol'] },
      { name: 'MOL V2000 文件', extensions: ['mol'] },
    ])

    expect(mocks.runOfficeProcess).toHaveBeenCalledWith(
      'office\\MolDesign.Office.exe',
      ['save-dialog'],
      {
        DefaultPath: 'benzene.mol',
        Filters: [
          { Name: 'MOL V3000 文件', Extensions: ['mol'] },
          { Name: 'MOL V2000 文件', Extensions: ['mol'] },
        ],
        OwnerHandle: '',
      },
      0,
    )
    expect(result).toEqual({ path: 'D:\\benzene.mol', formatIndex: 1 })
  })

  it('decodes the native owner handle using Windows little-endian pointer layout', async () => {
    vi.stubEnv('VITEST', '')
    mocks.runOfficeProcess.mockResolvedValue(
      JSON.stringify({ canceled: true, filePath: '', filterIndex: 1 }),
    )
    const handle = Buffer.alloc(8)
    handle.writeBigUInt64LE(0x0000000000012345n)
    const owner = {
      getNativeWindowHandle: () => handle,
    } as unknown as BaseWindow

    await showSaveFileDialog(owner, 'benzene.mol', [
      { name: 'MOL V3000 文件', extensions: ['mol'] },
    ])

    const payload = mocks.runOfficeProcess.mock.calls[0][2] as { OwnerHandle: string }
    expect(payload.OwnerHandle).toBe('12345')
  })
})

describe('Linux native path confirmation', () => {
  const filter = { name: 'V2000', extensions: ['mol'] }
  it('never authorizes a different path by silently appending a suffix', async () => {
    const save = vi.mocked(dialog.showSaveDialog)
    save.mockResolvedValueOnce({ canceled: false, filePath: '/d/sample' })
      .mockResolvedValueOnce({ canceled: true, filePath: '' })
    const { linuxSaveDialog } = await import('../../shells/electron/main/nativeDialogService')
    expect(await linuxSaveDialog(null, 'sample.mol', [filter])).toBeNull()
    expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ defaultPath: '/d/sample.mol' }))
    save.mockResolvedValueOnce({ canceled: false, filePath: '/d/a.MOL' })
    expect(await linuxSaveDialog(null, 'a.mol', [filter])).toEqual({ path: '/d/a.MOL', formatIndex: 0 })
  })

  it('refuses ambiguous or missing native filters', async () => {
    const { linuxSaveDialog } = await import('../../shells/electron/main/nativeDialogService')
    await expect(linuxSaveDialog(null, 'x', [filter, filter])).rejects.toThrow()
    await expect(linuxSaveDialog(null, 'x', [])).rejects.toThrow()
  })
})
