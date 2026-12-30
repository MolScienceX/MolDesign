import path from 'node:path'
import { expect, test, type Browser, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { _electron as electron, chromium } from 'playwright'

const runningApps: ElectronApplication[] = []
const runningBrowsers: Browser[] = []

/** web 与 web-prod 都是浏览器形态；web-prod 跑的是 dist-web 生产构建。 */
export function isBrowser(): boolean {
  const name = test.info().project.name
  return name === 'web' || name === 'web-prod'
}

function webUrl(): string {
  return process.env.MOLDESIGN_WEB_URL
    ?? (test.info().project.name === 'web-prod' ? 'http://127.0.0.1:5218/' : 'http://127.0.0.1:5217/')
}

export interface LaunchOptions {
  /** 页面创建后、导航前调用（web 形态可挂 request 监听；electron 形态在首窗口出现后调用）。 */
  onPageCreated?: (page: Page) => void | Promise<void>
  /** 桌面用例默认覆盖工作区对话框；原生基本属性窗专项用例显式开启。 */
  nativePropertiesWindow?: boolean
  /** Windows 打开方式传入的启动文档。 */
  startupFile?: string
}

export async function launchApp(options: LaunchOptions = {}): Promise<{ app?: ElectronApplication; page: Page }> {
  if (isBrowser()) {
    const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
      : {})
    runningBrowsers.push(browser)
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    await options.onPageCreated?.(page)
    await page.goto(webUrl())
    await expect(page.getByTestId('editor-status')).toHaveText(/分子结构编辑器已就绪|Molecular structure editor ready/, { timeout: 45_000 })
    return { page }
  }
  delete process.env.ELECTRON_RENDERER_URL
  const executablePath = process.env.MOLDESIGN_EXECUTABLE
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value
  }
  env.MOLDESIGN_USER_DATA_DIR = test.info().outputPath('user-data')
  env.MOLDESIGN_DIALOG_BACKEND = 'electron'
  env.MOLDESIGN_NATIVE_PROPERTIES_WINDOW = options.nativePropertiesWindow ? '1' : '0'
  // 从 Electron 应用（如 VS Code / 其他 Electron 终端）内部启动测试时，子进程会继承
  // ELECTRON_RUN_AS_NODE=1，导致 electron.exe 以 Node 模式运行、应用立刻退出。
  // 测试必须启动真正的 Electron 运行时，因此显式移除该变量。
  delete env.ELECTRON_RUN_AS_NODE
  const startup = options.startupFile ? [options.startupFile] : []
  const app = await electron.launch(executablePath
    ? { executablePath, args: ['.', ...startup], env }
    : { args: ['dist-test', ...startup], cwd: process.cwd(), env })
  runningApps.push(app)
  const page = await app.firstWindow()
  await options.onPageCreated?.(page)
  await expect(page.getByTestId('editor-status')).toHaveText(/分子结构编辑器已就绪|Molecular structure editor ready/, { timeout: 45_000 })
  return { app, page }
}

export async function closeApps(): Promise<void> {
  await Promise.all(runningApps.splice(0).map(async (app) => {
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false })
    }).catch(() => undefined)
    await app.close().catch(() => undefined)
  }))
  await Promise.all(runningBrowsers.splice(0).map((browser) => browser.close()))
}

/**
 * 打开核磁结果窗，返回承载结果视图的页面。
 * - 生产 Web：工作区内窗口，返回主页面；
 * - 诊断 Electron：B7-09B 的独立只读结果窗，返回新窗口的 Page。
 * 返回值的 DOM 结构与 `data-testid` 与工作区内视图一致，调用方用同一组定位器。
 */
/** 只触发真实核种入口，不等待结果窗出现（失败回退/延迟场景用）。 */
export async function triggerNmr(page: Page, nucleus: '1H' | '13C'): Promise<void> {
  const group = page.getByRole('button', { name: 'NMR谱学预测', exact: true })
  if (await group.isVisible()) await group.click({ delay: 550 })
  else await page.getByTestId('mold-overflow').click()
  await page.getByRole('button', { name: nucleus === '1H' ? '¹H 预测' : '¹³C 预测', exact: true }).click()
}

export async function openNmr(page: Page, nucleus: '1H' | '13C'): Promise<Page> {
  const app = runningApps.find(candidate => candidate.windows().includes(page))
  const nextWindow = app
    ? app.waitForEvent('window', { timeout: 60_000 })
    : null
  await triggerNmr(page, nucleus)
  if (!nextWindow) return page
  // 桌面壳的独立结果窗由主进程异步创建；同一入口在窗口创建失败时会退回工作区内窗口，
  // 因此等待有限时长的同时保留退回主页面，让失败停在断言而不是超时。
  const opened = await Promise.race([
    nextWindow,
    new Promise<null>(resolve => setTimeout(() => resolve(null), 20_000)),
  ])
  if (!opened) return page
  await opened.waitForLoadState('domcontentloaded').catch(() => undefined)
  return opened
}

/** 独立结果窗是否启用（桌面壳返回的 Page 与主页面不同）。 */
export function isNativeNmrSurface(main: Page, surface: Page): boolean {
  return surface !== main
}

function electronAppFor(page: Page): ElectronApplication | undefined {
  return runningApps.find(candidate => candidate.windows().includes(page))
}

/** 结果窗根节点携带的真实 `BrowserWindow.id`（仅桌面壳的独立结果窗）。 */
export async function nativeNmrWindowId(surface: Page): Promise<number | null> {
  const value = await surface.getByTestId('nmr-modal').getAttribute('data-nmr-window-id')
  const match = /^native-(\d+)$/.exec(value ?? '')
  return match ? Number(match[1]) : null
}

export async function setNativeNmrBounds(
  main: Page,
  windowId: number,
  bounds: Partial<{ x: number; y: number; width: number; height: number }>,
): Promise<{ x: number; y: number; width: number; height: number }> {
  const app = electronAppFor(main)
  if (!app) throw new Error('不是桌面壳页面，无法调整独立结果窗')
  const result = await app.evaluate(({ BrowserWindow }, payload) => {
    const window = BrowserWindow.fromId(payload.windowId)
    if (!window) throw new Error(`找不到结果窗 ${payload.windowId}`)
    window.setBounds({ ...window.getBounds(), ...payload.bounds })
    return window.getBounds()
  }, { windowId, bounds })
  // 等渲染层完成一次 ResizeObserver + 重排，再测量标签/谱轴。
  await new Promise(resolve => setTimeout(resolve, 150))
  return result
}

export async function controlNativeNmrWindow(  main: Page,
  windowId: number,
  action: 'focus' | 'minimize' | 'maximize' | 'restore' | 'close',
): Promise<{ minimized: boolean; maximized: boolean; visible: boolean; focused: boolean }> {
  const app = electronAppFor(main)
  if (!app) throw new Error('不是桌面壳页面，无法控制独立结果窗')
  return app.evaluate(({ BrowserWindow }, payload) => {
    const window = BrowserWindow.fromId(payload.windowId)
    if (!window) throw new Error(`找不到结果窗 ${payload.windowId}`)
    if (payload.action === 'focus') window.focus()
    else if (payload.action === 'minimize') window.minimize()
    else if (payload.action === 'maximize') window.maximize()
    else if (payload.action === 'restore') {
      if (window.isMinimized()) window.restore()
      if (window.isMaximized()) window.unmaximize()
    } else window.close()
    return { minimized: window.isMinimized(), maximized: window.isMaximized(), visible: window.isVisible(), focused: window.isFocused() }
  }, { windowId, action })
}

/** Close a native NMR result window through its system window; Web keeps the in-workspace close button. */
export async function closeNmrSurface(main: Page, surface: Page | Locator): Promise<void> {
  if ('goto' in surface) {
    const id = await nativeNmrWindowId(surface as Page)
    if (id !== null) {
      await controlNativeNmrWindow(main, id, 'close')
      return
    }
  }
  await (surface as Locator).getByRole('button', { name: /关闭 NMR 预测|Close NMR prediction/ }).click()
}

export async function nativeNmrWindowSnapshots(main: Page): Promise<{ id: number; nucleus: string; bounds: { x: number; y: number; width: number; height: number } }[]> {
  const app = electronAppFor(main)
  if (!app) return []
  return app.evaluate(() => {
    const probe = (globalThis as unknown as {
      __nmrResultWindowProbe?: { windows(): { id: number; nucleus: string; bounds: { x: number; y: number; width: number; height: number } }[] }
    }).__nmrResultWindowProbe
    return probe ? probe.windows() : []
  })
}

export async function saveThroughToolbar(page: Page): Promise<void> {
  await page.getByRole('button', { name: '保存（Ctrl+S）' }).click({ delay: 550 })
  await page.locator('.toolbar-dropdown').getByRole('button', { name: /^保存/ }).click()
}

const windowTitle = (name: string) => name + ' - 分子设计（MolDesign）'

/**
 * 保存之后的标题。桌面写入成功后显示文件名。
 * Web 只下载一份副本，不算已保存，标题和星号保持保存前的样子（AC-003 的 F-090）。
 */
export async function expectTitleAfterSave(page: Page, fileName: string, unsaved = '*未命名'): Promise<void> {
  await expect(page).toHaveTitle(windowTitle(isBrowser() ? unsaved : fileName))
}

/** 保存之后的状态栏。Web 下载副本后仍是未保存，理由同上。 */
export async function expectStateAfterSave(page: Page): Promise<void> {
  await expect(page.getByTestId('document-state')).toHaveText(isBrowser() ? '有未保存更改' : '文档已保存')
}

/**
 * 关闭一个标签，默认是当前标签。
 * Web 上带星号的图稿关闭时软件会询问，这里选「放弃修改」。问不问由标签上的星号决定，不靠等待去猜。
 * 桌面不处理询问，需要的用例自己应对原生对话框。
 */
export async function closeTab(page: Page, tab: Locator = page.locator('.document-tab.active')): Promise<void> {
  const asks = isBrowser() && ((await tab.locator('.document-tab-name').textContent()) ?? '').trim().startsWith('*')
  await tab.locator('.document-tab-close').click()
  if (asks) await page.getByTestId('unsaved-discard').click()
}

/**
 * Web 要得到一份已保存的图稿，只能打开下载下来的那一份：放弃原稿，从文件重开。
 * 桌面保存后已经是这个状态，不做任何事。重开后撤销历史是空的。
 */
export async function continueFromSavedCopy(page: Page, filePath: string): Promise<void> {
  if (!isBrowser()) return
  await closeTab(page)
  const choosing = page.waitForEvent('filechooser')
  await page.locator('.open-document-button').click()
  await (await choosing).setFiles(filePath)
  const name = path.basename(filePath)
  await expect(page).toHaveTitle(windowTitle(name))
  await waitForTabEditor(page, page.getByRole('tab', { selected: true }))
}

export async function mockSaveDialog(app: ElectronApplication, filePath: string, extension: string): Promise<void> {
  await app.evaluate(({ dialog }, { target, ext }) => {
    dialog.showSaveDialog = async (...args: unknown[]) => {
      const options = args.at(-1) as Electron.SaveDialogOptions
      const index = options.filters?.findIndex((filter) => filter.extensions.includes(ext)) ?? -1
      if (index < 0) throw new Error(`保存对话框缺少 .${ext} 格式`)
      return { canceled: false, filePath: target, filterIndex: index + 1 }
    }
  }, { target: filePath, ext: extension })
}

export async function expectStructure(page: Page, atoms: number, bonds: number, timeout = 5_000): Promise<void> {
  await expect.poll(() => page.evaluate(() => ({
    atoms: window.ketcher!.editor.struct().atoms.size,
    bonds: window.ketcher!.editor.struct().bonds.size,
  })), { timeout }).toEqual({ atoms, bonds })
}

export async function waitForTabEditor(page: Page, tab: Locator): Promise<void> {
  await expect(tab).toHaveAttribute('aria-selected', 'true')
  const id = (await tab.getAttribute('data-testid'))!.replace('document-tab-', '')
  await page.waitForFunction((tabId) => {
    const active = document.querySelector<HTMLElement>('.editor-tab-content.active')
    const editorArea = window.ketcher?.editor.render.clientArea
    return active?.dataset.tabId === tabId && !!editorArea && active.contains(editorArea)
  }, id)
}


export async function selectEnglishForNextLaunch(page: Page): Promise<void> {
  await page.locator('.menu-hamburger').click()
  await page.getByTestId('menu-group-language').click()
  await page.getByTestId('menu-language-en').click()
  await expect(page.getByTestId('menu-language-en')).toHaveAttribute('aria-checked', 'true')
  await page.locator('.menu-hamburger').click()
}

// Exercise explicit deletion before building the original multi-spot fixture.
export async function clearInitialPlateSpots(page: Page) {
  const dots = page.locator('[data-plate-id] .tlc-spot-hit')
  await expect(dots).toHaveCount(2)
  for (const remaining of [1, 0]) {
    await expect(page.locator('[data-spot-id]').first()).toHaveAttribute('data-rf', '0.0000')
    await dots.first().click()
    await page.keyboard.press('Delete')
    await expect(dots).toHaveCount(remaining)
  }
}

/** Scope to one host window. Playwright enters the opaque frame directly. */
export function nmrContent(host: Page | Locator): Locator {
  return host.frameLocator('iframe[title="MolSpect-NMR-offline"]').locator('.nmr-result-view')
}

// SVG screen coordinates are relative to the child viewport. Mouse coordinates
// are relative to the top page, including a dragged window's current offset.
export async function moveInNmr(page: Page, modal: Locator, point: { x: number; y: number }) {
  const frame = modal.locator('iframe[title="MolSpect-NMR-offline"]')
  if (frame.page() !== page) throw new Error('Unexpected window')
  // Wait for the restored frame to receive pointer events at the requested
  // viewport coordinate. No synthetic events, retries or forced hover.
  await frame.hover({ position: point })
}
