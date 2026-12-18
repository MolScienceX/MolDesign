import { spawn } from 'node:child_process'
import path from 'node:path'
import { app, BrowserWindow, dialog, net, type IpcMainInvokeEvent } from 'electron'
import Store from 'electron-store'
import { defaultUpdatePreferences, type UpdatePreferences, type UpdateStatus } from '../../../../shared/softwareUpdates'
import { message } from '../../../../shared/i18n'
import { UPDATE_PRODUCT, WINDOWS_ARCHITECTURES } from '../../../../shared/updateManifestFormat.mjs'
import { adaptWindowsUpdateBackend } from '../updates/updateBackendAdapter'
import { createElectronUpdateFetch } from '../updates/electronUpdateFetch'
import { clearStaleUpdateSessions, createUpdateStorage } from '../updates/updateLocalStorage'
import { builtinUpdateSource } from '../updates/updateSource'
import { UpdateInstallSite, type InstallSitePorts } from '../updates/updateInstallSite'
import { noUpdateStorage, type InstallSite, type ReadyInstaller } from '../updates/updateController'
import { createUpdateService, type UpdateEnvironment } from '../updates/updateService'
import { WindowsUpdateBackend } from '../updates/windowsUpdateBackend'
import { hasLiveOleSessions } from '../ole/oleWindow'
import { documentWindows, onWindowClosePrompt, onWindowDirty } from '../window'
import { assertString, handle } from './handle'

const STATUS_CHANNEL = 'updates:status'

/** 发给界面的状态只挑这些字段。安装包的路径、更新源的地址和后端的原始说明从来不在里面。 */
function publicStatus(status: UpdateStatus): UpdateStatus {
  const allowed: UpdateStatus = {
    currentVersion: status.currentVersion,
    phase: status.phase,
    preferences: { autoCheck: status.preferences.autoCheck, backgroundDownload: status.preferences.backgroundDownload },
  }
  const target = allowed as unknown as Record<string, unknown>
  for (const key of ['updatedVersion', 'version', 'releaseNotes', 'percent', 'failure', 'reason'] as const) {
    if (status[key] !== undefined) target[key] = status[key]
  }
  return allowed
}

function readPreferences(value: unknown): UpdatePreferences {
  if (typeof value !== 'object' || value === null) throw new TypeError('更新偏好必须是对象')
  const { autoCheck, backgroundDownload } = value as Record<string, unknown>
  if (typeof autoCheck !== 'boolean' || typeof backgroundDownload !== 'boolean') throw new TypeError('更新偏好必须是两个布尔值')
  // 别的键一律不要，包括旧的退出安装
  return { autoCheck, backgroundDownload }
}

/** 现场里什么都不做的一份，给没有更新后端的构建用。 */
const inertSite: InstallSite = {
  begin: () => undefined,
  end: () => undefined,
  exitReason: () => 'quit',
  settleDocuments: async () => 'aborted',
  changed: () => undefined,
  oleActive: () => false,
  readonlyResultWindows: () => 0,
  confirmClosingResultWindows: async () => false,
  cancel: () => undefined,
  holdWindow: () => false,
  reportDocuments: () => undefined,
  restart: async () => undefined,
}

/** 没有更新后端时用的环境：状态一直是不可用，一次请求都不发。 */
const unavailableEnvironment: UpdateEnvironment = Object.freeze<UpdateEnvironment>({
  currentVersion: '',
  backend: undefined,
  storage: noUpdateStorage,
  site: inertSite,
  prepared: Promise.resolve(),
  publish: () => undefined,
})

/**
 * 启动已复验的安装包。参数按 electron-builder 的 NSIS 模板（本仓库是 oneClick: false）：
 * --updated 跳过向导页，装完后应用带着 --updated 重新运行；协助式安装只在 /S 加 --force-run 时才自动运行。
 * 带 --updated 时安装程序不询问，等一小会儿就直接结束还在运行的应用，所以启动之后要马上退出。
 * 真实的升级过程和无签名 Windows 提示留两份受控候选包核实。等进程真的建起来了才算成功，被拦下时会拒绝。
 */
async function launchWindowsInstaller(installer: ReadyInstaller): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(installer.path, ['--updated', '/S', '--force-run'], { detached: true, stdio: 'ignore' })
    child.once('error', reject)
    child.once('spawn', () => {
      child.unref()
      resolve()
    })
  })
}

function watchWindows(watch: (window: BrowserWindow) => void): () => void {
  // 登记时已经开着的窗口和之后新开的窗口都要看到
  for (const window of BrowserWindow.getAllWindows()) watch(window)
  const created = (_event: unknown, window: BrowserWindow) => watch(window)
  app.on('browser-window-created', created)
  return () => { app.removeListener('browser-window-created', created) }
}

function sitePorts(onStillRunning: () => void): InstallSitePorts {
  return {
    documentWindows,
    openWindowCount: () => BrowserWindow.getAllWindows().length,
    oleActive: hasLiveOleSessions,
    onClosePrompt: onWindowClosePrompt,
    onDirty: onWindowDirty,
    onClosed: (listener) => watchWindows((window) => window.once('closed', () => listener(window.id))),
    onQuit: (listener) => {
      app.on('before-quit', listener)
      return () => { app.removeListener('before-quit', listener) }
    },
    onShutdown: (listener) => watchWindows((window) => {
      window.on('query-session-end', listener)
      window.on('session-end', listener)
    }),
    restart: async () => {
      // 安装程序已经启动：关掉剩下的窗口再退出。文档窗口此时都是干净的，关起来不会再问。
      for (const window of BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed()) window.close()
      }
      app.quit()
      // 退出没被打断的话应用很快就没了，这一句等不到。等到了说明还有窗口没关掉。
      setTimeout(() => {
        if (BrowserWindow.getAllWindows().some((window) => !window.isDestroyed())) onStillRunning()
      }, 3000).unref()
    },
  }
}

function pushStatus(status: UpdateStatus): void {
  const payload = publicStatus(status)
  for (const window of documentWindows()) {
    if (!window.webContents.isDestroyed()) window.webContents.send(STATUS_CHANNEL, payload)
  }
}

let liveSite: UpdateInstallSite | undefined

/** 当前安装现场，供只读结果窗登记和注销。 */
export function updateInstallSite(): UpdateInstallSite | undefined {
  return liveSite
}

type ConfirmResultWindows = (windowIds: readonly number[]) => Promise<boolean>

/**
 * 真实的运行环境。只有打包后的 Windows 版本才联系更新源：开发构建、别的平台和没写入内置源的时候
 * 更新不可用，一次请求都不发。源、公钥和可执行路径都在这里定下，渲染层只能请求动作。
 */
function liveUpdateEnvironment(onStillRunning: () => void, confirmResultWindows: ConfirmResultWindows): UpdateEnvironment | undefined {
  const arch = WINDOWS_ARCHITECTURES.find((item) => item === process.arch)
  const source = builtinUpdateSource
  if (process.platform !== 'win32' || !app.isPackaged || !arch || !source.baseUrl || !source.publicKey) return undefined
  const currentVersion = app.getVersion()
  const cacheRoot = path.join(app.getPath('userData'), 'update-cache')
  const site = new UpdateInstallSite(sitePorts(onStillRunning))
  site.setResultWindowConfirmation(confirmResultWindows)
  const backend = adaptWindowsUpdateBackend(
    new WindowsUpdateBackend(
      { product: UPDATE_PRODUCT, currentVersion, arch, channel: 'latest', publicKey: source.publicKey, baseUrl: source.baseUrl },
      cacheRoot,
      { fetch: createElectronUpdateFetch(net) },
    ),
    launchWindowsInstaller,
  )
  return {
    currentVersion,
    backend,
    site,
    storage: createUpdateStorage(new Store({ name: 'moldesign-updates' })),
    // 拿着单实例锁的只有这一个进程，启动时留下的会话目录都是旧的
    prepared: clearStaleUpdateSessions(cacheRoot),
    publish: pushStatus,
  }
}

export interface UpdateHooks {
  /** 渲染端请求关窗时问一句：安装尝试进行期间，最后一扇文档窗口先不关。 */
  holdWindow(window: BrowserWindow): boolean
  /** 文档窗口的渲染端就绪。 */
  rendererReady(window: BrowserWindow): void
}

/**
 * 更新的受限 IPC。请求只接受文档窗口的主框架；只读结果窗和别的页面拿到的是「不可用」。
 * 渲染端只能请求动作：要确认的版本只是一个断言，安装哪个文件由主进程决定。
 */
export function registerUpdateHandlers(
  createEnvironment: (onStillRunning: () => void, confirmResultWindows: ConfirmResultWindows) => UpdateEnvironment | undefined = liveUpdateEnvironment,
): UpdateHooks {
  const quitInterrupted = { report: (): void => undefined }
  let requestingWindowId: number | undefined
  const environment = createEnvironment(() => quitInterrupted.report(), async (windowIds) => {
    if (requestingWindowId === undefined) return false
    const owner = BrowserWindow.fromId(requestingWindowId)
    if (!owner || owner.isDestroyed()) return false
    const count = windowIds.length
    const { response } = await dialog.showMessageBox(owner, {
      type: 'question',
      title: message('update.title'),
      message: message('update.resultsTitle'),
      detail: message(count === 1 ? 'update.resultsOne' : 'update.resultsMany').replace('{count}', String(count)),
      buttons: [message('update.cancel'), message('update.resultsAccept')],
      defaultId: 0,
      cancelId: 0,
    })
    return response === 1
  })
  liveSite = environment?.site instanceof UpdateInstallSite ? environment.site : undefined
  const service = createUpdateService(environment ?? unavailableEnvironment)
  quitInterrupted.report = () => service.installFailed()
  const senderWindowId = (event: IpcMainInvokeEvent): number | undefined =>
    documentWindows().find((window) => window.webContentsId === event.sender.id && event.senderFrame === event.sender.mainFrame)?.id
  const stranger = (): UpdateStatus => ({ phase: 'unavailable', currentVersion: '', preferences: defaultUpdatePreferences })

  handle('updates:status', (event) => (senderWindowId(event) ? service.status() : stranger()))
  handle('updates:check', (event) => (senderWindowId(event) ? service.check() : stranger()))
  handle('updates:download', (event) => (senderWindowId(event) ? service.download() : stranger()))
  handle('updates:install', async (event, version: unknown) => {
    const windowId = senderWindowId(event)
    if (!windowId) return stranger()
    assertString(version, '要确认的版本')
    if (requestingWindowId !== undefined) return service.install(version)
    requestingWindowId = windowId
    try {
      return await service.install(version)
    } finally {
      requestingWindowId = undefined
    }
  })
  handle('updates:cancel', (event) => (senderWindowId(event) ? service.cancel() : stranger()))
  handle('updates:preferences', (event, value: unknown) => (senderWindowId(event) ? service.setPreferences(readPreferences(value)) : stranger()))
  handle('updates:documents', (event, outcome: unknown) => {
    const windowId = senderWindowId(event)
    if (!windowId) return undefined
    if (outcome !== 'not-saved') throw new TypeError('不认识的保存结果')
    service.reportDocuments(windowId)
    return undefined
  })

  return {
    holdWindow: (window) => service.holdWindow(window.id),
    rendererReady: (window) => {
      if (documentWindows().some((open) => open.id === window.id)) service.rendererReady()
    },
  }
}
