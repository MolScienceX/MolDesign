import { setNmrMenuMode } from './menu'
import { packageCommand, trackOutput } from './officialPackage'
import { createResultShelf } from '../../../shared/transientResults'
/**
 * B7-09B：Windows 独立只读核磁结果窗。
 *
 * - 由登记的文档主窗通过 `nmr-result:open` 请求创建，使用独立 BrowserWindow，
 *   共享标题栏提供拖动，保留独立窗口的边缘缩放；
 * - 每个窗口绑定打开瞬间的核种、结构快照、样式与生效语言，渲染层只读；
 * - 只加载专用 preload（`nmrResult.js`），不暴露文档、Office、安装等 IPC；
 * - 创建成功即通过 `readonlyResultWindows` 登记（更新站点同签名回调），
 *   `closed` 时注销；更新能力不可用时窗口仍可用；
 * - 导出授权绑定到“当前结果窗 + 本次保存选择”，单次使用，取消/关窗即清理。
 */
import path from 'node:path'
import { app, BrowserWindow, clipboard, screen, type IpcMainInvokeEvent } from 'electron'
import { APP_RENDERER_URL } from '../../../shared/branding'
import { message, normalizeLocale, type UiLocale } from '../../../shared/i18n'
import { isTrustedRendererUrl } from './ipcSecurity'
import { handle, assertString } from './ipc/handle'
import { writeDocumentAtomic } from './documentManager'
import { showSaveFileDialog } from './nativeDialogService'
import { decodePngPayload, MAX_NMR_IMAGE_BYTES } from './nmrExportPayload'
import { writeTextClipboard } from './officeService'
import { desktopWindowAppearance, isDocumentWindow } from './window'
import { readonlyResultWindows, type ReadonlyResultWindowRegistrar } from './readonlyResultWindows'
export { attachReadonlyResultWindowUpdateSite } from './readonlyResultWindows'

export type NmrResultNucleus = '1H' | '13C'
type ImageKind = 'svg' | 'png'

export interface NmrResultWindowInit {
  windowId: number
  nucleus: NmrResultNucleus
  /** 打开瞬间捕获的 molfile v2000；之后与主窗的文档、选区完全解耦。 */
  structure: string
  /** 打开瞬间的编辑器渲染选项，保证结果窗按来源文档样式绘制结构。 */
  options: Record<string, unknown>
  /** 主窗本次会话的生效语言；结果窗不读主窗后续的语言变化。 */
  locale: UiLocale
  /** 诊断构建：让结果窗直接进入失败态，验证双语失败文案。 */
  failPrediction?: boolean
}

interface NmrResultWindowRequest {
  nucleus: NmrResultNucleus
  structure: string
  options?: Record<string, unknown>
  locale?: UiLocale
}

interface ExportGrant {
  path: string
  kind: ImageKind
}

const MAX_STRUCTURE_BYTES = 4 * 1024 * 1024
const MAX_OPTIONS_BYTES = 64 * 1024
const MAX_TEXT_BYTES = 16 * 1024 * 1024
const LOAD_TIMEOUT_MS = 20_000
const DEFAULT_WIDTH = 920
// 标题栏及窄窗工具区占用一到两行：留出足以完整显示结构、谱图和许可页脚的高度。
const DEFAULT_HEIGHT = 660
const MIN_WIDTH = 420
const MIN_HEIGHT = 360

const inits = new Map<number, NmrResultWindowInit>()
const resultWindows = new Set<BrowserWindow>()
/** 每个结果窗最多一个待写入的导出授权；写入一次后即失效。 */
const exportGrants = new Map<number, ExportGrant>()
/** 每个结果窗的保存选择序号：迟到返回的选择不能覆盖更晚的一次。 */
const saveSequences = new Map<number, number>()
/** 诊断构建可替换保存对话框，用于制造可控的迟到返回；生产恒为 null。 */
let diagnosticSaveControl: { delayMs?: number; filePath?: string; cancel?: boolean } | null = null
let cascade = 0
let failNextCreate = false
let failNextLoad = false
let failNextPrediction = false

function nucleusTitle(_nucleus: NmrResultNucleus, _locale: UiLocale): string {
  // 系统标题固定为产品品牌；当前核种只显示在窗内标题。
  return '分子谱学-核磁 (MolSpect-NMR)'
}

function assertNucleus(value: unknown): asserts value is NmrResultNucleus {
  if (value !== '1H' && value !== '13C') throw new TypeError('不支持的核种')
}

/** 结果窗只允许声明过的图像类型：一个过滤器、单一扩展名。 */
function assertImageKind(value: unknown): ImageKind {
  if (!Array.isArray(value) || value.length !== 1) throw new TypeError('结果窗只允许保存 SVG 或 PNG')
  const filter = value[0]
  if (typeof filter !== 'object' || filter === null) throw new TypeError('文件过滤器必须是对象')
  const candidate = filter as Record<string, unknown>
  assertString(candidate.name, '文件过滤器名称')
  const extensions = candidate.extensions
  if (!Array.isArray(extensions) || extensions.length !== 1 || (extensions[0] !== 'svg' && extensions[0] !== 'png')) {
    throw new TypeError('结果窗只允许保存 SVG 或 PNG')
  }
  return extensions[0]
}

function withImageExtension(filePath: string, kind: ImageKind): string {
  const extension = path.extname(filePath).toLowerCase()
  if (!extension) return `${filePath}.${kind}`
  if (extension !== `.${kind}`) throw new Error(`保存目标必须是 .${kind} 文件`)
  return filePath
}

function rendererUrl(): string {
  // 正式包只加载受信本地页面；开发渲染地址只在未打包的开发环境生效。
  return app.isPackaged ? APP_RENDERER_URL : process.env.ELECTRON_RENDERER_URL ?? APP_RENDERER_URL
}

function trustedRendererUrl(): string | undefined {
  return app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL
}

function initialBounds(owner: BrowserWindow | null): { x?: number; y?: number; width: number; height: number } {
  const display = screen.getDisplayMatching(owner?.getBounds() ?? screen.getPrimaryDisplay().workArea)
  const area = display.workArea
  const width = Math.min(DEFAULT_WIDTH, Math.max(MIN_WIDTH, area.width - 80))
  const height = Math.min(DEFAULT_HEIGHT, Math.max(MIN_HEIGHT, area.height - 80))
  const step = 32 + (cascade % 6) * 28
  cascade += 1
  const ownerBounds = owner?.getBounds()
  const x = Math.max(area.x, Math.min((ownerBounds?.x ?? area.x) + step, area.x + area.width - width))
  const y = Math.max(area.y, Math.min((ownerBounds?.y ?? area.y) + step, area.y + area.height - height))
  return { x, y, width, height }
}

/** 等首帧加载完成；失败/超时由调用方销毁窗口，避免隐藏窗口残留。 */
function whenResultWindowLoaded(window: BrowserWindow): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false
    const timer = setTimeout(() => settle(new Error('结果窗加载超时')), LOAD_TIMEOUT_MS)
    const cleanup = () => {
      clearTimeout(timer)
      window.webContents.removeListener('did-finish-load', finish)
      window.webContents.removeListener('did-fail-load', fail)
      window.webContents.removeListener('render-process-gone', gone)
    }
    const settle = (error?: Error) => {
      if (settled) return
      settled = true
      cleanup()
      if (error) reject(error)
      else resolve()
    }
    const finish = () => settle()
    const fail = (_event: Electron.Event, code: number, description: string, _url: string, isMainFrame: boolean) => {
      if (isMainFrame) settle(new Error(`结果窗加载失败（${code} ${description}）`))
    }
    const gone = (_event: Electron.Event, details: Electron.RenderProcessGoneDetails) => {
      settle(new Error(`结果窗渲染进程退出（${details.reason}）`))
    }
    window.webContents.once('did-finish-load', finish)
    window.webContents.on('did-fail-load', fail)
    window.webContents.on('render-process-gone', gone)
  })
}

/** 真实创建结果窗；创建成功即登记。供 IPC 与测试探针调用。 */
export function createNmrResultWindow(request: NmrResultWindowRequest, owner: BrowserWindow | null = null): BrowserWindow {
  if (failNextCreate) {
    failNextCreate = false
    throw new Error('诊断注入：结果窗创建失败')
  }
  assertNucleus(request.nucleus)
  assertString(request.structure, '结构快照')
  if (Buffer.byteLength(request.structure, 'utf8') > MAX_STRUCTURE_BYTES) throw new Error('结构快照超过大小限制')
  const options = request.options ?? {}
  if (typeof options !== 'object' || options === null || Array.isArray(options)) throw new TypeError('渲染选项必须是对象')
  if (Buffer.byteLength(JSON.stringify(options), 'utf8') > MAX_OPTIONS_BYTES) throw new Error('渲染选项超过大小限制')
  const locale = normalizeLocale(request.locale)
  const bounds = initialBounds(owner)
  const window = new BrowserWindow({
    ...bounds,
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    show: false,
    ...desktopWindowAppearance(),
    backgroundColor: '#ffffff',
    title: nucleusTitle(request.nucleus, locale),
    webPreferences: {
      preload: path.join(__dirname, '../preload/nmrResult.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })
  resultWindows.add(window)
  const failPrediction = failNextPrediction
  failNextPrediction = false
  inits.set(window.id, {
    windowId: window.id,
    nucleus: request.nucleus,
    structure: request.structure,
    options,
    locale,
    ...(failPrediction ? { failPrediction: true } : {}),
  })
  // 与 更新站点同签名：窗口创建成功即登记，closed 时注销。
  readonlyResultWindows.register(window.id)

  window.setMenu(null)
  window.on('page-title-updated', (event) => event.preventDefault())
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event, url) => {
    if (!isTrustedRendererUrl(url, trustedRendererUrl())) event.preventDefault()
  })
  window.once('ready-to-show', () => {
    if (window.isDestroyed()) return
    window.show()
    window.focus()
  })
  window.once('closed', () => {
    inits.delete(window.id)
    resultWindows.delete(window)
    exportGrants.delete(window.id)
    saveSequences.delete(window.id)
    readonlyResultWindows.release(window.id)
  })
  const target = failNextLoad ? `${APP_RENDERER_URL.replace(/index\.html$/, '__nmr-result-load-failure__.html')}` : rendererUrl()
  failNextLoad = false
  void window.loadURL(target).catch(() => undefined)
  return window
}

export function isNmrResultWindow(windowId: number): boolean {
  return inits.has(windowId)
}

/** 主窗关闭时一并关闭只读结果窗，避免留下无主进程界面。 */
export function closeNmrResultWindows(): void {
  for (const window of [...resultWindows]) {
    if (!window.isDestroyed()) window.close()
  }
}

/** 结果窗可达的窗口标识与边界（诊断构建探针用）。 */
export function nmrResultWindowSnapshots(): { id: number; nucleus: string; bounds: Electron.Rectangle }[] {
  return [...resultWindows].filter((window) => !window.isDestroyed()).map((window) => ({
    id: window.id,
    nucleus: inits.get(window.id)?.nucleus ?? '',
    bounds: window.getBounds(),
  }))
}

function requireResultWindow(event: IpcMainInvokeEvent): BrowserWindow {
  if (event.senderFrame !== event.sender.mainFrame) throw new Error('Unexpected result frame')
  const window = BrowserWindow.fromWebContents(event.sender)
  if (!window || !isNmrResultWindow(window.id)) throw new Error('只读结果窗未登记，拒绝该请求')
  return window
}

type SaveSelectionResult = Awaited<ReturnType<typeof showSaveFileDialog>>

/** 保存对话框入口；诊断构建可注入延迟/取消，制造可复现的迟到返回。 */
async function chooseSaveTarget(
  window: BrowserWindow,
  defaultName: string,
  filters: { name: string; extensions: string[] }[],
): Promise<SaveSelectionResult> {
  const control = diagnosticSaveControl
  if (!control) return showSaveFileDialog(window, defaultName, filters)
  const delay = Math.max(0, Math.min(10_000, control.delayMs ?? 0))
  if (delay > 0) await new Promise<void>((resolve) => setTimeout(resolve, delay))
  if (control.cancel) return null
  return { path: control.filePath ?? '', formatIndex: 0 }
}

export function registerNmrResultHandlers(): void {
  const shelf = createResultShelf<unknown>()
  const owners = new WeakMap<BrowserWindow, AbortController>()
  handle('nmr-result:package', (event, command) => {
    const owner = BrowserWindow.fromWebContents(event.sender)
    if (!owner || event.senderFrame !== event.sender.mainFrame || (!isDocumentWindow(owner.id) && !isNmrResultWindow(owner.id))) {
      throw new Error('Invalid package owner')
    }
    return packageCommand(event.sender, command, isDocumentWindow(owner.id)).then(status => {
      setNmrMenuMode(status.mode)
      if (status.mode === 'revoked') closeNmrResultWindows()
      return status
    }, error => {
      if ((command as { action?: unknown })?.action === 'status') setNmrMenuMode('unavailable')
      throw error
    })
  })
  handle('nmr-result:temporary', (event, key, action, content, until) => {
    const owner = BrowserWindow.fromWebContents(event.sender)
    if (!owner || event.senderFrame !== event.sender.mainFrame || (!isDocumentWindow(owner.id) && !isNmrResultWindow(owner.id))) {
      throw new Error('Untrusted result owner')
    }
    if (typeof key !== 'string' || !/^nmr-[a-f0-9-]{36}$/.test(key) && key !== 'native-' + owner.id) return null
    if (isNmrResultWindow(owner.id) && key !== 'native-' + owner.id) return null
    const id = owner.id + '/' + key
    if (action === 'take' || action === 'discard') {
      const value = shelf.take(id)
      return action === 'take' && value ? JSON.stringify(value) : null
    }
    if (action !== 'keep' || typeof content !== 'string' || Buffer.byteLength(content) > 32 * 1024 * 1024 ||
        typeof until !== 'number' || !Number.isSafeInteger(until)) return null
    let controller = owners.get(owner)
    if (!controller) {
      const grant = new AbortController()
      controller = grant
      owners.set(owner, grant)
      owner.once('closed', () => grant.abort())
      owner.webContents.once('render-process-gone', () => grant.abort())
    }
    return shelf.keep(id, JSON.parse(content), controller.signal, until) ? 'kept' : null
  })
  handle('nmr-result:open', async (event: IpcMainInvokeEvent, payload: unknown) => {
    if (event.senderFrame !== event.sender.mainFrame) throw new Error('Unexpected result frame')
    const requester = BrowserWindow.fromWebContents(event.sender)
    // 创建入口只接受登记的文档主窗：只读结果窗、OLE 之外的匿名窗口一律拒绝。
    if (!requester || !isDocumentWindow(requester.id) || isNmrResultWindow(requester.id)) {
      throw new Error('只有登记的文档主窗可以打开核磁结果窗')
    }
    if (typeof payload !== 'object' || payload === null) throw new TypeError('核磁结果窗参数无效')
    const candidate = payload as Record<string, unknown>
    const window = createNmrResultWindow({
      nucleus: candidate.nucleus as NmrResultNucleus,
      structure: candidate.structure as string,
      options: candidate.options as Record<string, unknown> | undefined,
      locale: candidate.locale as UiLocale | undefined,
    }, requester)
    try {
      await whenResultWindowLoaded(window)
    } catch (error) {
      if (!window.isDestroyed()) window.destroy()
      throw error
    }
    return { windowId: window.id }
  })

  handle('nmr-result:init', (event: IpcMainInvokeEvent) => {
    const window = requireResultWindow(event)
    return inits.get(window.id) ?? null
  })

  handle('nmr-result:copy-text', async (event: IpcMainInvokeEvent, text: unknown) => {
    requireResultWindow(event)
    assertString(text, '剪贴板文本')
    if (Buffer.byteLength(text, 'utf8') > MAX_TEXT_BYTES) throw new Error('剪贴板文本超过大小限制')
    // 与主窗「复制峰表」同一条通道：Windows 上清掉旧的化学私有格式，只留纯文本。
    if (process.platform === 'win32') {
      await writeTextClipboard(text)
    } else {
      clipboard.clear()
      await clipboard.writeText(text)
    }
  })

  handle('nmr-result:save', async (event: IpcMainInvokeEvent, defaultName: unknown, filters: unknown) => {
    const window = requireResultWindow(event)
    // 关窗后不能再读 BrowserWindow.id（销毁对象属性可能抛错），先定格标识。
    const windowId = window.id
    assertString(defaultName, '默认文件名')
    const kind = assertImageKind(filters)
    const locale = inits.get(windowId)?.locale ?? 'zh-CN'
    // 本次选择的序号：只有最新一次选择可以登记授权。
    const sequence = (saveSequences.get(windowId) ?? 0) + 1
    saveSequences.set(windowId, sequence)
    // 新选择开始时先清掉该窗旧授权；旧选择的迟到返回不会把它恢复。
    exportGrants.delete(windowId)
    const selection = await chooseSaveTarget(window, defaultName, [{
      name: message(kind === 'svg' ? 'nmr.filterSvg' : 'nmr.filterPng', kind === 'svg' ? 'SVG 矢量图' : 'PNG 图片', locale),
      extensions: [kind],
    }])
    // 迟到返回：窗口已关、已换窗，或期间又发起了更新的保存选择 → 本次作废。
    if (window.isDestroyed() || !inits.has(windowId) || saveSequences.get(windowId) !== sequence) return null
    if (!selection) return null
    const target = withImageExtension(selection.path, kind)
    // 授权只属于这个结果窗和这一次选择；不进入应用级共享授权集合。
    exportGrants.set(windowId, { path: target, kind })
    return { path: target, formatIndex: selection.formatIndex }
  })

  handle('nmr-result:write', async (event: IpcMainInvokeEvent, filePath: unknown, content: unknown, encoding: unknown) => {
    const window = requireResultWindow(event)
    assertString(filePath, '文件路径')
    assertString(content, '文件内容')
    if (encoding !== 'utf8' && encoding !== 'base64') throw new TypeError('不支持的文件编码')
    const grant = exportGrants.get(window.id)
    if (!grant || grant.path !== filePath) {
      throw new Error('未授权的导出目标：请先在当前结果窗重新选择保存位置')
    }
    // 单次导出：无论校验或写入是否成功，本次授权立即作废。
    exportGrants.delete(window.id)
    if (grant.kind === 'svg') {
      if (encoding !== 'utf8') throw new TypeError('SVG 导出必须是文本')
      if (!content.trimStart().startsWith('<svg')) throw new Error('导出内容不是 SVG')
      if (Buffer.byteLength(content, 'utf8') > MAX_NMR_IMAGE_BYTES) throw new Error('SVG 导出超过大小限制')
      await trackOutput(event.sender, writeDocumentAtomic(filePath, content))
      return
    }
    if (encoding !== 'base64') throw new TypeError('PNG 导出必须是 Base64')
    // 先按 Base64 字符长度挡超大输入，再解码并核对实际字节数与 PNG 签名。
    const bytes = decodePngPayload(content)
    await trackOutput(event.sender, writeDocumentAtomic(filePath, bytes))
  })

  handle('nmr-result:close', (event: IpcMainInvokeEvent) => {
    requireResultWindow(event)
    BrowserWindow.fromWebContents(event.sender)?.close()
  })
}

/**
 * 诊断构建探针：允许 E2E 在主进程用同签名的回调验证登记/注销，
 * 读取真实窗口数量与边界，或注入一次创建/加载失败。生产构建不安装。
 */
export function installNmrResultWindowProbe(): void {
  const probe = {
    attach(register: ReadonlyResultWindowRegistrar) {
      readonlyResultWindows.setRegistrar(register)
      return readonlyResultWindows.ids()
    },
    ids: () => readonlyResultWindows.ids(),
    windows: () => nmrResultWindowSnapshots(),
    grants: () => [...exportGrants.keys()],
    saveControl: (control: { delayMs?: number; filePath?: string; cancel?: boolean } | null) => { diagnosticSaveControl = control },
    failNextCreate: () => { failNextCreate = true },
    failNextLoad: () => { failNextLoad = true },
    failNextPrediction: () => { failNextPrediction = true },
  }
  ;(globalThis as Record<string, unknown>).__nmrResultWindowProbe = probe
}
