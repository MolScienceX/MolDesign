import path from 'node:path'
import { sessionLocale } from '../../../shared/i18n'
import { dialog, type BaseWindow, type FileFilter } from 'electron'
import { officeResourcePath, runOfficeProcess } from './officeService'

export interface SaveDialogSelection {
  path: string
  formatIndex: number
}

type NativeSaveResponse = {
  canceled: boolean
  filePath: string
  filterIndex: number
}

// Confirm the final path in the native picker, including any overwrite prompt.
// IPC authorizes only this exact path. Never append an extension after consent.
export async function linuxSaveDialog(owner: BaseWindow | null, defaultPath: string, filters: FileFilter[]): Promise<SaveDialogSelection | null> {
  const extension = filters[0]?.extensions[0]
  if (filters.length !== 1 || filters[0].extensions.length !== 1 || !/^[a-z0-9]+$/i.test(extension ?? '')) {
    throw new Error('保存前须明确选择一种文件类型')
  }
  const suffix = '.' + extension.toLowerCase()
  let title: string | undefined
  for (;;) {
    const options = { defaultPath, filters, title }
    const result = owner ? await dialog.showSaveDialog(owner, options) : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return null
    if (result.filePath.toLowerCase().endsWith(suffix)) return { path: result.filePath, formatIndex: 0 }
    defaultPath = result.filePath + suffix
    title = (sessionLocale() === 'en' ? 'Confirm filename ending in ' : '请确认文件名以此扩展名结尾 ') + suffix
  }
}

export async function showSaveFileDialog(
  owner: BaseWindow | null,
  defaultName: string,
  filters: FileFilter[],
): Promise<SaveDialogSelection | null> {
  if (process.platform === 'linux') return linuxSaveDialog(owner, defaultName, filters)
  if (process.platform !== 'win32' || process.env.MOLDESIGN_DIALOG_BACKEND === 'electron' || process.env.VITEST) {
    const options = { defaultPath: defaultName, filters }
    const result = owner
      ? await dialog.showSaveDialog(owner, options)
      : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return null
    const testFilterIndex = (result as typeof result & { filterIndex?: unknown }).filterIndex
    return {
      path: result.filePath,
      formatIndex: typeof testFilterIndex === 'number' ? testFilterIndex - 1 : 0,
    }
  }

  let nativeOwner = ''
  if (owner && 'getNativeWindowHandle' in owner) {
    const handle = (owner as Electron.BrowserWindow).getNativeWindowHandle()
    if (handle.length !== 4 && handle.length !== 8) {
      throw new Error('无法读取应用窗口句柄')
    }
    nativeOwner = handle.length === 8
      ? handle.readBigUInt64LE(0).toString(16)
      : handle.readUInt32LE(0).toString(16)
  }
  const output = await runOfficeProcess(
    officeResourcePath(path.join('office', 'MolDesign.Office.exe')),
    ['save-dialog'],
    {
      DefaultPath: defaultName,
      Filters: filters.map((filter) => ({
        Name: filter.name,
        Extensions: filter.extensions,
      })),
      OwnerHandle: nativeOwner,
    },
    0,
  )
  const result = JSON.parse(output) as NativeSaveResponse
  if (result.canceled || !result.filePath) return null
  if (!Number.isInteger(result.filterIndex) || result.filterIndex < 1 || result.filterIndex > filters.length) {
    throw new Error('系统保存对话框返回了无效的文件类型')
  }
  return { path: result.filePath, formatIndex: result.filterIndex - 1 }
}
