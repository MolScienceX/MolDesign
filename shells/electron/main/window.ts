import { appendFile } from 'node:fs/promises'
import path from 'node:path'
import { app, BrowserWindow, dialog, type WebContents } from 'electron'
import { APP_RENDERER_URL, PRODUCT_NAME } from '../../../shared/branding'
import { message } from '../../../shared/i18n'
import { isTrustedRendererUrl } from './ipcSecurity'

type WindowState = {
  dirty: boolean
  closePromptOpen: boolean
  unresponsive: boolean
}

/** 还开着的文档窗口，带未保存标记；供更新安装前的保护核对和状态推送使用。 */
export interface DocumentWindowState {
  readonly id: number
  readonly webContentsId: number
  readonly webContents: WebContents
  readonly dirty: boolean
  readonly unresponsive: boolean
  close(): void
}

type ClosePromptChoice = 'save' | 'discard' | 'cancel'
const closePromptListeners = new Set<(windowId: number, choice: ClosePromptChoice) => void>()
const dirtyListeners = new Set<(windowId: number, dirty: boolean) => void>()

const windowStates = new Map<number, WindowState>()
/** B7-09B：可发起核磁结果窗的文档主窗（含 OLE 文档窗）；只读结果窗不在其中。 */
const documentWindowIds = new Set<number>()

export function isDocumentWindow(windowId: number): boolean {
  return documentWindowIds.has(windowId)
}

export function setWindowDirty(window: BrowserWindow, dirty: boolean): void {
  const state = windowStates.get(window.id)
  if (!state) {
    return
  }

  if (state.dirty === dirty) return
  state.dirty = dirty
  for (const listener of dirtyListeners) listener(window.id, dirty)
}

/** 关窗提示有了结果时通知：用户选了保存全部、不保存还是取消。 */
export function onWindowClosePrompt(listener: (windowId: number, choice: ClosePromptChoice) => void): () => void {
  closePromptListeners.add(listener)
  return () => { closePromptListeners.delete(listener) }
}

/** 窗口的未保存标记变了。 */
export function onWindowDirty(listener: (windowId: number, dirty: boolean) => void): () => void {
  dirtyListeners.add(listener)
  return () => { dirtyListeners.delete(listener) }
}

export function documentWindows(): DocumentWindowState[] {
  return [...windowStates].flatMap(([id, state]) => {
    const window = BrowserWindow.fromId(id)
    if (!window || window.isDestroyed()) return []
    return [{
      id, webContentsId: window.webContents.id, webContents: window.webContents,
      dirty: state.dirty, unresponsive: state.unresponsive, close: () => window.close(),
    }]
  })
}

/** 主窗与只读结果窗使用相同的应用图标和自绘标题栏。 */
export function desktopWindowAppearance() {
  const resources = app.isPackaged && process.resourcesPath
    ? process.resourcesPath
    : path.resolve(__dirname, '../../resources')
  const filename = process.platform === 'win32' ? 'icon.ico' : app.isPackaged ? 'icon.png' : 'icon-preview.png'
  return { frame: false, autoHideMenuBar: true, icon: path.join(resources, filename) }
}

export function createMainWindow(mode: 'document' | 'ole' = 'document') {
  const mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    ...desktopWindowAppearance(),
    title: PRODUCT_NAME,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      additionalArguments: mode === 'ole' ? ['--moldesign-ole-window'] : [],
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })
  const state: WindowState = {
    dirty: false,
    closePromptOpen: false,
    unresponsive: false,
  }
  windowStates.set(mainWindow.id, state)
  documentWindowIds.add(mainWindow.id)
  let lastCrashAt: number | undefined
  let discardCloseTimer: ReturnType<typeof setTimeout> | undefined

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit') return
    state.unresponsive = false
    const at = Date.now()
    const reloadAutomatically = lastCrashAt === undefined || at - lastCrashAt > 60_000
    lastCrashAt = at
    const log = path.join(app.getPath('userData'), 'moldesign-crash.log')
    const line = `${new Date(at).toISOString()} ${details.reason} ${details.exitCode}\n`
    void (async () => {
      await appendFile(log, line, 'utf8').catch(console.error)
      if (mainWindow.isDestroyed() || lastCrashAt !== at) return
      if (reloadAutomatically) {
        mainWindow.webContents.reload()
        return
      }
      const { response } = await dialog.showMessageBox(mainWindow, {
        type: 'warning',
        title: message('window.rendererCrashTitle'),
        message: message('window.rendererCrashMessage'),
        buttons: [message('window.rendererReload'), message('window.rendererExit')],
        defaultId: 0,
        cancelId: 1,
        noLink: true,
      })
      if (mainWindow.isDestroyed() || lastCrashAt !== at) return
      if (response === 0) mainWindow.webContents.reload()
      else mainWindow.destroy()
    })().catch(console.error)
  })

  mainWindow.webContents.on('unresponsive', () => {
    if (state.unresponsive) return
    state.unresponsive = true
    void dialog.showMessageBox(mainWindow, {
      type: 'warning',
      title: message('window.rendererUnresponsiveTitle'),
      message: message('window.rendererUnresponsiveMessage'),
      buttons: [message('window.rendererWait'), message('window.rendererReload')],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    }).then(({ response }) => {
      if (response === 1 && !mainWindow.isDestroyed() && state.unresponsive) mainWindow.webContents.reload()
    }).catch(console.error)
  })

  mainWindow.webContents.on('responsive', () => {
    state.unresponsive = false
  })

  mainWindow.on('close', (event) => {
    if (!state.dirty && !state.unresponsive) {
      return
    }

    event.preventDefault()
    if (state.closePromptOpen || discardCloseTimer) {
      return
    }

    state.closePromptOpen = true
    if (state.unresponsive) {
      void dialog.showMessageBox(mainWindow, {
        type: 'warning',
        title: message('window.rendererUnresponsiveTitle'),
        message: message('window.rendererForceCloseMessage'),
        buttons: [message('window.rendererForceClose'), message('window.closePromptCancel')],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
      }).then(({ response }) => {
        if (response === 0 && !mainWindow.isDestroyed()) {
          state.dirty = false
          mainWindow.destroy()
        }
      }).catch(console.error).finally(() => {
        state.closePromptOpen = false
      })
      return
    }
    void dialog
      .showMessageBox(mainWindow, {
        type: 'warning',
        title: message('window.closePromptTitle'),
        message: message('window.closePromptMessage'),
        buttons: [
          message('window.closePromptSaveAll'),
          message('window.closePromptDiscard'),
          message('window.closePromptCancel'),
        ],
        defaultId: 0,
        cancelId: 2,
        noLink: true,
      })
      .then(({ response }) => {
        const choice: ClosePromptChoice = response === 0 ? 'save' : response === 1 ? 'discard' : 'cancel'
        for (const listener of closePromptListeners) listener(mainWindow.id, choice)
        if (mainWindow.isDestroyed()) {
          return
        }

        if (response === 0) {
          mainWindow.webContents.send('menu:action', 'save-all-and-close')
        } else if (response === 1) {
          discardCloseTimer = setTimeout(() => {
            discardCloseTimer = undefined
            if (mainWindow.isDestroyed()) return
            state.dirty = false
            mainWindow.close()
          }, 5000)
          mainWindow.webContents.send('menu:action', 'discard-drafts-and-close')
        }
      })
      .catch(() => undefined)
      .finally(() => {
        state.closePromptOpen = false
      })
  })

  mainWindow.once('closed', () => {
    clearTimeout(discardCloseTimer)
    windowStates.delete(mainWindow.id)
    documentWindowIds.delete(mainWindow.id)
  })

  mainWindow.once('ready-to-show', () => {
    mainWindow.show()
  })

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  const rendererUrl = process.env.ELECTRON_RENDERER_URL
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isTrustedRendererUrl(url, rendererUrl)) {
      event.preventDefault()
    }
  })

  // 键盘处理单层化：编辑与视图键全部由渲染层 keydown 独占实现，
  // 主进程不再拦截，避免与菜单 accelerator、渲染层形成三条互相竞争的通道。

  if (rendererUrl) {
    void mainWindow.loadURL(rendererUrl)
  } else {
    void mainWindow.loadURL(APP_RENDERER_URL)
  }

  return mainWindow
}
