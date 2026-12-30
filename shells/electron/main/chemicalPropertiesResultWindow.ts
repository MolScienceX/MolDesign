/**
 * T04：基本属性独立只读结果窗。
 *
 * 与核磁结果窗共用 `readonlyResultWindows` 登记和系统窗口生命周期；主窗把
 * `ChemicalPropertiesState` 快照送进来，窗口只显示同一份请求结果，不再持有
 * 编辑器、文档或计算能力。
 */
import path from 'node:path'
import { app, BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { APP_RENDERER_URL } from '../../../shared/branding'
import { normalizeLocale, type UiLocale } from '../../../shared/i18n'
import { isTrustedRendererUrl } from './ipcSecurity'
import { handle } from './ipc/handle'
import { desktopWindowAppearance, isDocumentWindow } from './window'
import { readonlyResultWindows } from './readonlyResultWindows'
import type { ChemicalPropertiesState } from '../../../packages/core/src/ketcher/chemicalPropertiesRequest'

interface PropertiesResultInit {
  windowId: number
  state: ChemicalPropertiesState | null
  locale: UiLocale
}

const MAX_STATE_BYTES = 8 * 1024 * 1024
const DEFAULT_WIDTH = 760
const DEFAULT_HEIGHT = 760
const MIN_WIDTH = 420
const MIN_HEIGHT = 360

function windowTitle(locale: UiLocale): string {
  return locale === 'en' ? 'Basic properties' : '基本属性'
}

const inits = new Map<number, PropertiesResultInit>()
const windows = new Set<BrowserWindow>()
const owners = new Map<number, number>()

function rendererUrl(): string {
  return app.isPackaged ? APP_RENDERER_URL : process.env.ELECTRON_RENDERER_URL ?? APP_RENDERER_URL
}

function trustedRendererUrl(): string | undefined {
  return app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL
}

function assertState(value: unknown): ChemicalPropertiesState | null {
  if (value === null) return null
  if (typeof value !== 'object' || Array.isArray(value)) throw new TypeError('基本属性结果无效')
  if (Buffer.byteLength(JSON.stringify(value), 'utf8') > MAX_STATE_BYTES) throw new Error('基本属性结果超过大小限制')
  return value as ChemicalPropertiesState
}

function initialBounds(owner: BrowserWindow | null): { x?: number; y?: number; width: number; height: number } {
  const area = (owner?.getBounds() ?? { x: 80, y: 80, width: 1200, height: 800 })
  return {
    x: Math.max(0, area.x + 60),
    y: Math.max(0, area.y + 60),
    width: Math.min(DEFAULT_WIDTH, Math.max(MIN_WIDTH, area.width - 120)),
    height: Math.min(DEFAULT_HEIGHT, Math.max(MIN_HEIGHT, area.height - 120)),
  }
}

export function createPropertiesResultWindow(
  state: ChemicalPropertiesState | null,
  locale: UiLocale,
  owner: BrowserWindow | null = null,
): BrowserWindow {
  const bounds = initialBounds(owner)
  const window = new BrowserWindow({
    ...bounds,
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    show: false,
    ...desktopWindowAppearance(),
    backgroundColor: '#ffffff',
    title: windowTitle(locale),
    webPreferences: {
      preload: path.join(__dirname, '../preload/propertiesResult.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })
  windows.add(window)
  const init: PropertiesResultInit = { windowId: window.id, state, locale }
  inits.set(window.id, init)
  if (owner) owners.set(window.id, owner.id)
  readonlyResultWindows.register(window.id)
  window.setMenu(null)
  window.on('page-title-updated', (event) => event.preventDefault())
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event, url) => {
    if (!isTrustedRendererUrl(url, trustedRendererUrl())) event.preventDefault()
  })
  window.once('ready-to-show', () => {
    if (!window.isDestroyed()) {
      window.show()
      window.focus()
    }
  })
  window.once('closed', () => {
    inits.delete(window.id)
    windows.delete(window)
    const ownerId = owners.get(window.id)
    owners.delete(window.id)
    readonlyResultWindows.release(window.id)
    if (ownerId !== undefined) {
      const ownerWindow = BrowserWindow.fromId(ownerId)
      if (ownerWindow && !ownerWindow.isDestroyed()) ownerWindow.webContents.send('properties-result:closed', window.id)
    }
  })
  window.webContents.on('did-fail-load', (_event, _code, _description, _url, isMainFrame) => {
    if (!isMainFrame || window.isDestroyed()) return
    // 结果页本地主文档失败：关闭窗口；closed 统一释放只读登记。
    window.close()
  })
  void window.loadURL(rendererUrl()).catch(() => undefined)
  return window
}

export function registerPropertiesResultHandlers(): void {
  handle('properties-result:open', async (event: IpcMainInvokeEvent, payload: unknown) => {
    const requester = BrowserWindow.fromWebContents(event.sender)
    if (!requester || !isDocumentWindow(requester.id)) throw new Error('只有登记的文档主窗可以打开基本属性窗')
    if (typeof payload !== 'object' || payload === null) throw new TypeError('基本属性窗参数无效')
    const candidate = payload as { state?: unknown; locale?: unknown }
    const state = assertState(candidate.state ?? null)
    const locale = normalizeLocale(candidate.locale)
    const window = createPropertiesResultWindow(state, locale, requester)
    // 只有本地结果页真正加载成功才把窗口交给渲染端；加载失败时关闭窗口并
    // 让调用方回退到工作区结果，而不是返回一扇空白无主窗。
    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        window.webContents.removeListener('did-finish-load', finish)
        window.webContents.removeListener('did-fail-load', fail)
        window.removeListener('closed', closed)
      }
      const finish = () => { cleanup(); resolve() }
      const fail = (_event: unknown, code: number, description: string, _url: string, isMainFrame: boolean) => {
        if (!isMainFrame) return
        cleanup()
        reject(new Error(`基本属性结果页加载失败（${code}）：${description}`))
      }
      const closed = () => { cleanup(); reject(new Error('基本属性结果页在加载完成前关闭')) }
      window.webContents.once('did-finish-load', finish)
      window.webContents.on('did-fail-load', fail)
      window.once('closed', closed)
    })
    return { windowId: window.id }
  })

  handle('properties-result:update', async (event: IpcMainInvokeEvent, payload: unknown) => {
    const requester = BrowserWindow.fromWebContents(event.sender)
    if (!requester || !isDocumentWindow(requester.id)) throw new Error('只有登记的文档主窗可以更新基本属性窗')
    if (typeof payload !== 'object' || payload === null) throw new TypeError('基本属性更新参数无效')
    const candidate = payload as { windowId?: unknown; state?: unknown }
    if (typeof candidate.windowId !== 'number') throw new TypeError('基本属性窗标识无效')
    const window = BrowserWindow.fromId(candidate.windowId)
    if (!window || !inits.has(candidate.windowId)) throw new Error('基本属性窗未登记')
    if (owners.get(candidate.windowId) !== requester.id) throw new Error('基本属性窗不属于该主窗')
    const state = assertState(candidate.state)
    if (state === null) throw new TypeError('基本属性更新结果不能为空')
    const init = inits.get(candidate.windowId)
    if (!init) throw new Error('基本属性窗未登记')
    init.state = state
    window.webContents.send('properties-result:state', state)
  })

  handle('properties-result:close-window', async (event: IpcMainInvokeEvent, windowId: unknown) => {
    const requester = BrowserWindow.fromWebContents(event.sender)
    if (!requester || !isDocumentWindow(requester.id)) throw new Error('只有登记的文档主窗可以关闭基本属性窗')
    if (typeof windowId !== 'number') throw new TypeError('基本属性窗标识无效')
    const window = BrowserWindow.fromId(windowId)
    if (!window || !inits.has(windowId)) throw new Error('基本属性窗未登记')
    if (owners.get(windowId) !== requester.id) throw new Error('基本属性窗不属于该主窗')
    window.close()
  })

  handle('properties-result:init', async (event: IpcMainInvokeEvent) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    if (!window || !inits.has(window.id)) throw new Error('基本属性窗未登记')
    return inits.get(window.id)
  })

  handle('properties-result:close', async (event: IpcMainInvokeEvent) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    if (!window || !inits.has(window.id)) throw new Error('基本属性窗未登记')
    window.close()
  })
}

export function closePropertiesResultWindows(): void {
  for (const window of [...windows]) {
    if (!window.isDestroyed()) window.close()
  }
}

export function propertiesResultWindowSnapshots(): { id: number; bounds: Electron.Rectangle }[] {
  return [...windows].filter((window) => !window.isDestroyed()).map((window) => ({ id: window.id, bounds: window.getBounds() }))
}

export function installPropertiesResultWindowProbe(): void {
  ;(globalThis as Record<string, unknown>).__propertiesResultWindowProbe = {
    windows: () => propertiesResultWindowSnapshots(),
    ids: () => readonlyResultWindows.ids(),
  }
}
