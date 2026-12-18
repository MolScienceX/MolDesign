import path from 'node:path'
import { realpathSync } from 'node:fs'
import { app, BrowserWindow, dialog, type FileFilter, type IpcMainInvokeEvent } from 'electron'
import { MAX_DOCUMENT_BYTES, readBinaryDocument, readDocument, writeDocumentAtomic } from '../documentManager'
import { decodeBase64 } from '../binary'
import { showSaveFileDialog } from '../nativeDialogService'
import { assertString, handle } from './handle'

const MAX_RECENT_FILES = 10

type RecentFilesSchema = {
  recentFiles: string[]
}

type RecentFilesChanged = (recentFiles: string[]) => void

function assertFilters(value: unknown): FileFilter[] {
  if (!Array.isArray(value)) {
    throw new TypeError('文件过滤器必须是数组')
  }

  return value.map((filter, index) => {
    if (typeof filter !== 'object' || filter === null || Array.isArray(filter)) {
      throw new TypeError(`第 ${index + 1} 个文件过滤器必须是对象`)
    }

    const candidate = filter as Record<string, unknown>
    assertString(candidate.name, `第 ${index + 1} 个文件过滤器的名称`)
    if (
      !Array.isArray(candidate.extensions) ||
      !candidate.extensions.every((extension) => typeof extension === 'string')
    ) {
      throw new TypeError(`第 ${index + 1} 个文件过滤器的扩展名必须是字符串数组`)
    }

    return { name: candidate.name, extensions: [...candidate.extensions] }
  })
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

const MAX_AUTHORIZED_PATHS = 128
const authorizedPaths = new Set<string>()

export function authorizePath(filePath: string): void {
  const resolved = path.resolve(filePath)
  // Set 保持插入顺序：先删后加即为 LRU 触碰，超出上限时淘汰最久未用的路径。
  authorizedPaths.delete(resolved)
  authorizedPaths.add(resolved)
  // 符号链接/重解析点：同时登记真实目标，保证按 realpath 检查时仍可命中。
  try {
    const canonical = realpathSync.native(resolved)
    if (canonical !== resolved) {
      authorizedPaths.delete(canonical)
      authorizedPaths.add(canonical)
    }
  } catch {
    // 文件尚不存在（受控创建）时只登记 resolve 结果。
  }
  while (authorizedPaths.size > MAX_AUTHORIZED_PATHS) {
    const oldest = authorizedPaths.values().next().value
    if (oldest === undefined) break
    authorizedPaths.delete(oldest)
  }
}

export function isAuthorizedPath(candidate: string): boolean {
  return authorizedPaths.has(path.resolve(candidate))
}

function assertAuthorizedPath(filePath: string): void {
  if (!authorizedPaths.has(path.resolve(filePath))) {
    throw new Error('未授权的文件路径：请先通过打开/另存对话框选择该文件')
  }
}

export async function registerFileHandlers(onRecentFilesChanged: RecentFilesChanged): Promise<string[]> {
  const { default: Store } = await import('electron-store')
  const store = new Store<RecentFilesSchema>({
    name: 'moldesign-recent-files',
    defaults: { recentFiles: [] },
  })
  const storedRecentFiles: unknown = store.get('recentFiles')
  const validRecentFiles = Array.isArray(storedRecentFiles)
    ? storedRecentFiles.filter(
        (filePath): filePath is string => typeof filePath === 'string',
      )
    : []
  let recentFiles = [...new Set(validRecentFiles)].slice(0, MAX_RECENT_FILES)

  const updateRecentFiles = (nextRecentFiles: string[]): void => {
    recentFiles = nextRecentFiles
    store.set('recentFiles', recentFiles)
    onRecentFilesChanged([...recentFiles])
  }

  const addRecent = (filePath: string): void => {
    const absolutePath = path.resolve(filePath)
    app.addRecentDocument(absolutePath)
    updateRecentFiles([
      absolutePath,
      ...recentFiles.filter((recentFile) => recentFile !== absolutePath),
    ].slice(0, MAX_RECENT_FILES))
  }

  /**
   * S02-02：最近文件只恢复“读取已知文档”的能力，不恢复写入权限。
   * 写入仍必须由打开/另存对话框显式授权；这样既保留最近文件打开，又不把历史列表当作永久授权。
   */
  const assertReadablePath = (filePath: string): void => {
    const resolved = path.resolve(filePath)
    if (authorizedPaths.has(resolved)) return
    if (recentFiles.some((recentFile) => path.resolve(recentFile) === resolved)) return
    throw new Error('未授权的文件路径：请先通过打开/另存对话框选择该文件')
  }

  handle('dialog:open', async (event: IpcMainInvokeEvent, filters: unknown) => {
    const validatedFilters = assertFilters(filters)
    const owner = BrowserWindow.fromWebContents(event.sender)
    const options: Electron.OpenDialogOptions = {
      properties: ['openFile'],
      filters: validatedFilters,
    }
    const result = owner
      ? await dialog.showOpenDialog(owner, options)
      : await dialog.showOpenDialog(options)

    if (result.canceled || result.filePaths.length === 0) {
      return null
    }

    const filePath = result.filePaths[0]
    authorizePath(filePath)
    let content: string
    try {
      content = await readDocument(filePath)
    } catch (error) {
      throw new Error(`读取文件失败：${errorMessage(error)}`, { cause: error })
    }
    addRecent(filePath)
    return {
      path: filePath,
      content,
      ...(/\.(mold|cdx)$/i.test(filePath) ? { encoding: 'base64' } : {}),
    }
  })

  handle(
    'dialog:save',
    async (event: IpcMainInvokeEvent, defaultName: unknown, filters: unknown) => {
      assertString(defaultName, '默认文件名')
      const validatedFilters = assertFilters(filters)
      const owner = BrowserWindow.fromWebContents(event.sender)
      const selection = await showSaveFileDialog(owner, defaultName, validatedFilters)
      if (selection) authorizePath(selection.path)
      return selection
    },
  )

  handle('fs:can-write', (_event, filePath: unknown) => {
    assertString(filePath, '文件路径')
    return isAuthorizedPath(filePath)
  })

  handle('fs:read', async (_event, filePath: unknown) => {
    assertString(filePath, '文件路径')
    assertReadablePath(filePath)
    let content: string
    try {
      content = await readDocument(filePath)
    } catch (error) {
      throw new Error(`读取文件失败：${errorMessage(error)}`, { cause: error })
    }
    addRecent(filePath)
    return content
  })

  handle('fs:read-binary', async (_event, filePath: unknown) => {
    assertString(filePath, '文件路径')
    assertReadablePath(filePath)
    let content: string
    try {
      content = await readBinaryDocument(filePath)
    } catch (error) {
      throw new Error(`读取文件失败：${errorMessage(error)}`, { cause: error })
    }
    addRecent(filePath)
    return content
  })

  handle('fs:write', async (_event, filePath: unknown, content: unknown) => {
    assertString(filePath, '文件路径')
    assertString(content, '文件内容')
    assertAuthorizedPath(filePath)
    try {
      await writeDocumentAtomic(filePath, content)
    } catch (error) {
      throw new Error(`写入文件失败：${errorMessage(error)}`, { cause: error })
    }
    addRecent(filePath)
  })

  handle(
    'fs:write-binary',
    async (_event, filePath: unknown, base64Content: unknown) => {
      assertString(filePath, '文件路径')
      assertString(base64Content, '二进制文件内容')
      assertAuthorizedPath(filePath)
      try {
        const content = decodeBase64(base64Content, MAX_DOCUMENT_BYTES)
        await writeDocumentAtomic(filePath, content)
      } catch (error) {
        throw new Error(`写入二进制文件失败：${errorMessage(error)}`, { cause: error })
      }
      addRecent(filePath)
    },
  )

  handle('recent:list', () => [...recentFiles])
  handle('recent:clear', () => {
    updateRecentFiles([])
    app.clearRecentDocuments()
  })

  return [...recentFiles]
}
