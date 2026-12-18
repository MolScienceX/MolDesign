import path from 'node:path'
import { appendFile } from 'node:fs/promises'
import { app, BrowserWindow, shell, type IpcMainInvokeEvent } from 'electron'
import { setWindowDirty } from './window'
import { BUILD_DIAGNOSTICS } from '../shared/buildFlags'
import { registerFileHandlers } from './ipc/files'
import { registerOfficeHandlers } from './ipc/office'
import { registerPreferenceHandlers } from './ipc/preferences'
import { registerTemplatePluginHandlers } from './ipc/templatePlugins'
import { assertString, handle } from './ipc/handle'
import { registerUpdateHandlers, type UpdateHooks } from './ipc/updates'
export { authorizePath } from './ipc/files'

export async function registerIpcHandlers(
  onRecentFilesChanged: (files: string[]) => void = () => {},
  onRendererReady: (windowId: number) => void = () => {},
  // 更新的请求在这里登记。不传真实环境时更新不可用，一次请求都不发。
  updates: UpdateHooks = registerUpdateHandlers(() => undefined),
): Promise<string[]> {
  const recentFiles = await registerFileHandlers(onRecentFilesChanged)
  await registerPreferenceHandlers()
  await registerTemplatePluginHandlers()
  registerOfficeHandlers()

  handle('window:control', (event, action: unknown) => {
    if (action !== 'minimize' && action !== 'maximize' && action !== 'fullscreen' && action !== 'close') {
      throw new TypeError('不支持的窗口控制命令')
    }
    const window = BrowserWindow.fromWebContents(event.sender)
    if (!window) throw new Error('无法确定需要控制的窗口')
    if (action === 'minimize') window.minimize()
    else if (action === 'fullscreen') window.setFullScreen(!window.isFullScreen())
    else if (action === 'maximize') {
      if (window.isMaximized()) window.unmaximize()
      else window.maximize()
    } else if (!updates.holdWindow(window)) window.close()
  })

  handle('app:set-dirty', (event: IpcMainInvokeEvent, dirty: unknown) => {
    if (typeof dirty !== 'boolean') {
      throw new TypeError('未保存状态必须是布尔值')
    }

    const window = BrowserWindow.fromWebContents(event.sender)
    if (!window) {
      throw new Error('无法确定需要更新状态的窗口')
    }
    setWindowDirty(window, dirty)
  })

  handle('app:renderer-ready', (event: IpcMainInvokeEvent) => {
    const owner = BrowserWindow.fromWebContents(event.sender)
    if (!owner) {
      throw new Error('无法确定已就绪的窗口')
    }
    onRendererReady(owner.id)
    updates.rendererReady(owner)
  })

  // 反馈表的文字链接：只把 https 地址交给系统默认浏览器，不在应用内打开网页。
  handle('shell:open-external', async (_event, rawUrl: unknown) => {
    assertString(rawUrl, '外部链接')
    if (rawUrl.length > 2048) throw new TypeError('外部链接过长')
    const url = new URL(rawUrl)
    if (url.protocol !== 'https:') throw new TypeError('只允许打开 https 链接')
    await shell.openExternal(url.toString())
  })

  if (BUILD_DIAGNOSTICS) {
    handle('diagnostics:write', async (_event, message: unknown) => {
      assertString(message, '诊断内容')
      await appendFile(path.join(app.getPath('userData'), 'moldesign-renderer-diagnostic.log'), `${new Date().toISOString()} ${message.slice(0, 32_000)}\n`, 'utf8')
    })
  }

  return [...recentFiles]
}
