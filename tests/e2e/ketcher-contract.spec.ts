import { mkdir, rm } from 'node:fs/promises'
import path from 'node:path'
import react from '@vitejs/plugin-react'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { _electron as electron } from 'playwright'
import { createServer, type Plugin, type ViteDevServer } from 'vite'

const directory = path.resolve('test-results', 'ketcher-contract')
let app: ElectronApplication
let developmentServer: ViteDevServer | undefined

/**
 * 开发态测试服务器与 `shells/web/vite.config.ts` 的 dev CSP 保持一致：
 * Vite 对 openchemlib-extended 的依赖预打包仍使用 eval，dev 放行、生产模板保持严格。
 */
const devCsp: Plugin = {
  name: 'ketcher-contract-dev-csp',
  apply: 'serve',
  transformIndexHtml(html) {
    return html.replace(
      "script-src 'self' 'wasm-unsafe-eval'",
      "script-src 'self' 'wasm-unsafe-eval' 'unsafe-eval'",
    )
  },
}

async function launch(development = false): Promise<Page> {
  delete process.env.ELECTRON_RENDERER_URL
  if (development) {
    developmentServer = await createServer({
      configFile: false,
      root: path.resolve('shells/web'),
      define: { global: 'globalThis', process: JSON.stringify({ env: {}, browser: true }) },
      resolve: { alias: { events: 'events/' } },
      plugins: [react(), devCsp],
      server: { host: '127.0.0.1', port: 5220, strictPort: true },
    })
    await developmentServer.listen()
    process.env.ELECTRON_RENDERER_URL = 'http://127.0.0.1:5220'
  }
  app = await electron.launch({
    ...(process.env.MOLDESIGN_EXECUTABLE ? { executablePath: process.env.MOLDESIGN_EXECUTABLE } : { args: ['dist-test'], cwd: process.cwd() }),
    env: { ...process.env, MOLDESIGN_USER_DATA_DIR: path.join(directory, 'user-data'), MOLDESIGN_DIALOG_BACKEND: 'electron' },
  })
  const page = await app.firstWindow()
  await page.waitForFunction(() => Boolean(window.ketcher), undefined, { timeout: 45_000 })
  return page
}

test.beforeEach(async () => { await rm(directory, { recursive: true, force: true }); await mkdir(directory, { recursive: true }) })
test.afterEach(async () => {
  delete process.env.ELECTRON_RENDERER_URL
  await developmentServer?.close()
  developmentServer = undefined
  if (!app) return
  await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false }) }).catch(() => undefined)
  await app.close()
})

test('K-C06/K-C10 原生 testid、按钮隐藏与旋转控制契约', async () => {
  const page = await launch()
  for (const id of ['zoom-selector', 'settings-button', 'select-rectangle', 'erase', 'enhanced-stereo', 'undo', 'redo']) {
    await expect(page.locator(`[data-testid="${id}"]`).first()).toHaveCount(1)
  }
  for (const id of ['open', 'save', 'clear', 'about', 'help']) {
    await expect(page.locator(`[data-testid="${id}"]`)).toHaveCount(0)
  }
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await page.evaluate(() => window.ketcher!.editor.selection('all'))
  await expect(page.getByTestId('mold-transform-rotate')).toHaveCount(0)
  expect(await page.evaluate(() => typeof window.ketcher!.editor.rotateController.rerender)).toBe('function')
})

test('K-C11 未收录英文在开发态产生带原文的告警', async () => {
  const page = await launch(true)
  const warnings: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'warning') warnings.push(message.text())
  })
  await page.evaluate(() => {
    const element = document.createElement('div')
    element.textContent = 'Uncatalogued English Label'
    document.querySelector('[data-ketcher-editor]')!.appendChild(element)
  })
  await expect.poll(() => warnings.some((warning) => warning.includes('[i18n-miss]') && warning.includes('Uncatalogued English Label'))).toBe(true)
  await page.screenshot({ path: test.info().outputPath('ketcher-i18n-miss.png') })
})

test('K-C17 实际编辑器只保留 32 步结构撤销', async () => {
  const page = await launch()
  await page.evaluate(() => {
    const editor = window.ketcher!.editor as unknown as { subscribe(name: string, cb: () => void): unknown; tool(name: string, opts?: unknown): unknown }
    const probe = window as unknown as { __changeCount: number }
    probe.__changeCount = 0
    editor.subscribe('change', () => { probe.__changeCount += 1 })
    editor.tool('atom', { label: 'C' })
  })

  const box = await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').boundingBox()
  if (!box || box.width < 500 || box.height < 320) throw new Error('K-C17 需要能够容纳 8 × 5 点击点的画布')
  for (let index = 0; index < 40; index += 1) {
    await page.mouse.click(box.x + 40 + (index % 8) * 60, box.y + 40 + Math.floor(index / 8) * 60)
    await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(index + 1)
  }

  const drawn = await page.evaluate(() => {
    const editor = window.ketcher!.editor
    return {
      atoms: editor.struct().atoms.size,
      changeCount: (window as unknown as { __changeCount: number }).__changeCount,
      historyLength: editor.historyStack.length,
      historyPtr: editor.historyPtr,
    }
  })
  console.info(`K-C17 绘制 40 次 ${JSON.stringify(drawn)}`)
  expect(drawn).toEqual({ atoms: 40, changeCount: 40, historyLength: 32, historyPtr: 32 })

  const undone = await page.evaluate(() => {
    const editor = window.ketcher!.editor
    let undoErrors = 0
    for (let index = 0; index < 40; index += 1) {
      try { editor.undo() } catch { undoErrors += 1 }
    }
    return { atoms: editor.struct().atoms.size, historyPtr: editor.historyPtr, undoErrors }
  })
  console.info(`K-C17 请求撤销 40 次 ${JSON.stringify(undone)}`)
  expect(undone).toMatchObject({ atoms: 8, historyPtr: 0 })
})
