import path from 'node:path'
import { app, BrowserWindow } from 'electron'
import { handleAppProtocol, registerAppScheme } from './protocol'
import { createMainWindow } from './window'
import { installApplicationMenu } from './menu'
import { authorizePath, registerIpcHandlers } from './ipc'
import { registerUpdateHandlers, updateInstallSite } from './ipc/updates'
import { extractFileArg } from './documentManager'
import { extractOleSessionArg } from './ole/oleLaunchService'
import { notifyOleRendererReady, openOleWindow } from './ole/oleWindow'
import { attachReadonlyResultWindowUpdateSite, closeNmrResultWindows, installNmrResultWindowProbe, registerNmrResultHandlers } from './nmrResultWindow'
import { closePropertiesResultWindows, installPropertiesResultWindowProbe, registerPropertiesResultHandlers } from './chemicalPropertiesResultWindow'
import { BUILD_DIAGNOSTICS } from '../shared/buildFlags'
import { APPLICATION_ID } from '../../../shared/branding'

const userDataDirectory = process.env.MOLDESIGN_USER_DATA_DIR
if (userDataDirectory !== undefined) {
  app.setPath('userData', userDataDirectory)
}

registerAppScheme()
app.setAppUserModelId(APPLICATION_ID)

const hasSingleInstanceLock = app.requestSingleInstanceLock()
let mainWindow: BrowserWindow | null = null
const readyWindowIds = new Set<number>()
const pendingOpenPaths: string[] = []

function flushOpenWithQueue(): void {
  const window = mainWindow
  if (!window || window.isDestroyed() || !readyWindowIds.has(window.id)) {
    return
  }

  while (pendingOpenPaths.length > 0) {
    const filePath = pendingOpenPaths.shift()
    if (filePath) {
      window.webContents.send('file:open-with', filePath)
    }
  }
}

function createAndTrackMainWindow(): BrowserWindow {
  const window = createMainWindow()
  mainWindow = window
  window.webContents.on('did-start-navigation', (_event, _url, _isInPlace, isMainFrame) => {
    if (isMainFrame) {
      readyWindowIds.delete(window.id)
    }
  })
  window.once('closed', () => {
    readyWindowIds.delete(window.id)
    if (mainWindow === window) {
      mainWindow = null
      // 只读结果窗是主窗的派生窗口；主窗真正关闭后不留下无主界面。
      closeNmrResultWindows()
      closePropertiesResultWindows()
    }
  })
  return window
}

function sendOpenWith(filePath: string): void {
  authorizePath(filePath)
  if (!mainWindow || mainWindow.isDestroyed()) {
    createAndTrackMainWindow()
  }
  pendingOpenPaths.push(filePath)
  flushOpenWithQueue()
}

if (!hasSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', (_event, argv, workingDirectory) => {
    const oleSessionId = process.platform === 'win32' ? extractOleSessionArg(argv) : null
    if (oleSessionId) {
      openOleWindow(oleSessionId)
      return
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) {
        mainWindow.restore()
      }
      mainWindow.focus()
    }

    const filePath = extractFileArg(argv, workingDirectory)
    if (filePath) {
      sendOpenWith(filePath)
    }
  })

  void app.whenReady().then(async () => {
    handleAppProtocol(path.join(__dirname, '../renderer'))
    registerNmrResultHandlers()
    registerPropertiesResultHandlers()
    if (BUILD_DIAGNOSTICS) {
      installNmrResultWindowProbe()
      installPropertiesResultWindowProbe()
    }
    const recentFiles = await registerIpcHandlers(
      (nextRecentFiles) => {
        installApplicationMenu(nextRecentFiles)
      },
      (windowId) => {
        readyWindowIds.add(windowId)
        notifyOleRendererReady(windowId)
        flushOpenWithQueue()
      },
      // 更新源、公钥和安装包的位置都在主进程里定下；渲染端只能请求动作
      registerUpdateHandlers(),
    )
    const site = updateInstallSite()
    if (site) attachReadonlyResultWindowUpdateSite(site)
    installApplicationMenu(recentFiles)
    const initialOleSessionId = process.platform === 'win32' ? extractOleSessionArg(process.argv) : null
    if (initialOleSessionId) {
      openOleWindow(initialOleSessionId)
    } else {
      createAndTrackMainWindow()
    }

    const initialFilePath = extractFileArg(process.argv)
    if (initialFilePath) {
      sendOpenWith(initialFilePath)
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createAndTrackMainWindow()
      }
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit()
    }
  })
}
