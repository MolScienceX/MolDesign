import { nmrContent } from './helpers'
import { mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { selectEnglishForNextLaunch, closeApps, closeNmrSurface, launchApp, nativeNmrWindowId, openNmr, triggerNmr, waitForTabEditor } from './helpers'

test.afterEach(closeApps)

const DENSE = 'CCc1ccc(C)cc1'
const DENSE_1H = ['1.21', '2.33', '2.60', '7.16', '7.50']

interface WindowBounds { id: number; nucleus: string; bounds: { x: number; y: number; width: number; height: number } }

function desktopOnly(testInfo: { project: { name: string } }): void {
  test.skip(testInfo.project.name !== 'electron-core', '独立只读结果窗只在桌面壳交付')
}

async function resultWindows(app: ElectronApplication): Promise<WindowBounds[]> {
  return app.evaluate(() => (globalThis as unknown as { __nmrResultWindowProbe: { windows(): WindowBounds[] } }).__nmrResultWindowProbe.windows())
}

async function probeIds(app: ElectronApplication): Promise<number[]> {
  return app.evaluate(() => (globalThis as unknown as { __nmrResultWindowProbe: { ids(): number[] } }).__nmrResultWindowProbe.ids())
}

async function probeGrants(app: ElectronApplication): Promise<number[]> {
  return app.evaluate(() => (globalThis as unknown as { __nmrResultWindowProbe: { grants(): number[] } }).__nmrResultWindowProbe.grants())
}

async function exists(filePath: string): Promise<boolean> {
  return readFile(filePath).then(() => true, () => false)
}

async function prepare(page: Page, smiles: string, bondLength: number): Promise<void> {
  await page.evaluate((value) => window.ketcher!.setMolecule(value), smiles)
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await page.evaluate(() => window.ketcher!.editor.selection('all'))
  await page.evaluate((value) => window.ketcher!.editor.setOptions(JSON.stringify({ bondLength: value })), bondLength)
}

async function mockSaveDialog(app: ElectronApplication, target: string): Promise<void> {
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath, filterIndex: 1 })
  }, target)
}

async function setSaveControl(app: ElectronApplication, control: { delayMs?: number; filePath?: string; cancel?: boolean } | null): Promise<void> {
  await app.evaluate((_electron, value) => (globalThis as unknown as {
    __nmrResultWindowProbe: { saveControl(next: typeof value): void }
  }).__nmrResultWindowProbe.saveControl(value), control)
}

/** 发起保存但不等待：promise 留在页面数组里，返回槽位号。 */
async function startSave(surface: Page, name: string, extension: 'svg' | 'png'): Promise<number> {
  return surface.evaluate(({ name: fileName, extension: ext }) => {
    const host = window as unknown as {
      nmrResultApi: { saveFile(n: string, f: { name: string; extensions: string[] }[]): Promise<unknown> }
      __saves?: Promise<unknown>[]
    }
    host.__saves ??= []
    host.__saves.push(host.nmrResultApi.saveFile(fileName, [{ name: 'image', extensions: [ext] }]))
    return host.__saves.length - 1
  }, { name, extension })
}

async function readSave(surface: Page, index: number): Promise<{ path?: string } | null> {
  return surface.evaluate(async (slot) => {
    const host = window as unknown as { __saves?: Promise<{ path?: string } | null>[] }
    return host.__saves ? await host.__saves[slot] : null
  }, index)
}

async function writeViaApi(surface: Page, target: string, content: string, encoding: 'utf8' | 'base64'): Promise<string> {
  return surface.evaluate(async (payload) => {
    try {
      await (window as unknown as { nmrResultApi: { writeFile(p: string, c: string, e: string): Promise<void> } }).nmrResultApi.writeFile(payload.target, payload.content, payload.encoding)
      return 'ok'
    } catch (error) {
      return (error as Error).message
    }
  }, { target, content, encoding })
}

test('B7-09B-R 切稿竞态：结构、样式锁定发起请求的图稿', async ({}, testInfo) => {
  desktopOnly(testInfo)
  test.setTimeout(240_000)
  const { app: desktop, page } = await launchApp()
  if (!desktop) throw new Error('需要桌面壳')
  const app = desktop
  await prepare(page, DENSE, 1.8)
  await page.evaluate(() => { (globalThis as unknown as { __MOLDESIGN_DIAG_NMR_CONVERT_DELAY__: number }).__MOLDESIGN_DIAG_NMR_CONVERT_DELAY__ = 1500 })

  const next = app.waitForEvent('window', { timeout: 60_000 })
  await triggerNmr(page, '1H')
  // 结构转换尚未结束就新建并切到 B 稿，改掉 B 的样式。
  await page.getByTestId('new-document-tab').click()
  await waitForTabEditor(page, page.getByRole('tab').nth(1))
  await prepare(page, 'CCO', 1.2)

  const nmr = await next
  await nmr.waitForLoadState('domcontentloaded').catch(() => undefined)
  await expect(nmrContent(nmr).locator('.nmr-shift-label')).toHaveCount(5, { timeout: 90_000 })
  expect(await nmrContent(nmr).locator('.nmr-shift-label').evaluateAll(nodes => nodes.map(node => node.childNodes[0]?.textContent))).toEqual(DENSE_1H)
  await expect(nmr.getByTestId('nmr-modal')).toHaveAttribute('data-nmr-render-bond-length', '1.8')
  await test.info().attach('switch-during-conversion.json', {
    body: JSON.stringify({ labels: DENSE_1H, bondLength: 1.8, source: 'A', active: 'B' }, null, 2),
    contentType: 'application/json',
  })

  await page.evaluate(() => { (globalThis as unknown as { __MOLDESIGN_DIAG_NMR_CONVERT_DELAY__: number }).__MOLDESIGN_DIAG_NMR_CONVERT_DELAY__ = 0 })
  const carbon = await openNmr(page, '13C')
  await expect(nmrContent(carbon).locator('.nmr-shift-label')).toHaveCount(2, { timeout: 90_000 })
  await expect(carbon.getByTestId('nmr-modal')).toHaveAttribute('data-nmr-render-bond-length', '1.2')
})

test('B7-09B-R 原生创建失败：用同一份快照回退，不重读活动稿', async ({}, testInfo) => {
  desktopOnly(testInfo)
  test.setTimeout(240_000)
  const { app: desktop, page } = await launchApp()
  if (!desktop) throw new Error('需要桌面壳')
  const app = desktop
  await prepare(page, DENSE, 1.8)
  await app.evaluate(() => (globalThis as unknown as { __nmrResultWindowProbe: { failNextCreate(): void } }).__nmrResultWindowProbe.failNextCreate())
  await triggerNmr(page, '1H')
  const modal = page.getByTestId('nmr-modal')
  await expect(modal).toBeVisible({ timeout: 30_000 })
  await expect(modal.locator('iframe')).toHaveAttribute('sandbox', 'allow-scripts', { timeout: 60000 })
  await expect(modal.locator('.nmr-result-view')).toHaveCount(0)
  await expect(nmrContent(page).locator('.nmr-shift-label')).toHaveCount(5, { timeout: 90_000 })
  expect(await nmrContent(page).locator('.nmr-shift-label').evaluateAll(nodes => nodes.map(node => node.childNodes[0]?.textContent))).toEqual(DENSE_1H)
  expect(app.windows()).toHaveLength(1)

  // 换到另一份图稿后，回退窗仍保留 A 的峰；随后原生入口恢复正常。
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await page.evaluate(() => window.ketcher!.editor.selection('all'))
  await expect(nmrContent(page).locator('.nmr-shift-label')).toHaveCount(5)
  const native = await openNmr(page, '13C')
  await expect(nmrContent(native).locator('.nmr-shift-label')).toHaveCount(2, { timeout: 90_000 })
  expect((await resultWindows(app)).length).toBe(1)
})

test('B7-09B-R 原生加载失败：清理窗口与登记后回退', async ({}, testInfo) => {
  desktopOnly(testInfo)
  test.setTimeout(240_000)
  const { app: desktop, page } = await launchApp()
  if (!desktop) throw new Error('需要桌面壳')
  const app = desktop
  await prepare(page, DENSE, 1.8)
  await app.evaluate(() => {
    const host = globalThis as unknown as {
      __nmrResultWindowProbe: { attach(register: (id: number) => () => void): number[]; failNextLoad(): void }
      __nmrRegEvents: [string, number][]
    }
    host.__nmrRegEvents = []
    host.__nmrResultWindowProbe.attach((windowId: number) => {
      host.__nmrRegEvents.push(['register', windowId])
      return () => { host.__nmrRegEvents.push(['unregister', windowId]) }
    })
    host.__nmrResultWindowProbe.failNextLoad()
  })
  const failedWindow = app.waitForEvent('window', { timeout: 60_000 })
  await triggerNmr(page, '1H')
  await failedWindow.catch(() => undefined)

  const modal = page.getByTestId('nmr-modal')
  await expect(modal).toBeVisible({ timeout: 30_000 })
  await expect(nmrContent(page).locator('.nmr-shift-label')).toHaveCount(5, { timeout: 90_000 })
  expect(await nmrContent(page).locator('.nmr-shift-label').evaluateAll(nodes => nodes.map(node => node.childNodes[0]?.textContent))).toEqual(DENSE_1H)
  await expect.poll(async () => (await resultWindows(app)).length).toBe(0)
  expect(await probeIds(app)).toEqual([])
  const events = await app.evaluate(() => (globalThis as unknown as { __nmrRegEvents: [string, number][] }).__nmrRegEvents)
  expect(events.filter(event => event[0] === 'register')).toHaveLength(1)
  expect(events.filter(event => event[0] === 'unregister')).toHaveLength(1)

  const retry = await openNmr(page, '1H')
  await expect(nmrContent(retry).locator('.nmr-shift-label')).toHaveCount(5, { timeout: 90_000 })
  expect((await resultWindows(app)).length).toBe(1)
})

test('B7-09B-R 导出授权：单窗单次、声明图像类型、关窗清理', async ({}, testInfo) => {
  desktopOnly(testInfo)
  test.setTimeout(300_000)
  const { app: desktop, page } = await launchApp()
  if (!desktop) throw new Error('需要桌面壳')
  const app = desktop
  const output = test.info().outputPath('grants')
  await mkdir(output, { recursive: true })
  await prepare(page, 'c1ccccc1', 1.8)
  const nmr = await openNmr(page, '1H')
  await expect(nmrContent(nmr).locator('.nmr-shift-label')).toHaveCount(1, { timeout: 90_000 })
  const windowId = (await nativeNmrWindowId(nmr))!

  const write = (surface: Page, target: string, content: string, encoding: 'utf8' | 'base64') => surface.evaluate(async (payload) => {
    try {
      await (window as unknown as { nmrResultApi: { writeFile(p: string, c: string, e: string): Promise<void> } }).nmrResultApi.writeFile(payload.target, payload.content, payload.encoding)
      return 'ok'
    } catch (error) {
      return (error as Error).message
    }
  }, { target, content, encoding })

  const unsaved = path.join(output, 'never-saved.svg')
  expect(await write(nmr, unsaved, '<svg xmlns="http://www.w3.org/2000/svg"></svg>', 'utf8')).not.toBe('ok')
  expect(await exists(unsaved)).toBe(false)

  const first = path.join(output, 'first.svg')
  await mockSaveDialog(app, first)
  const target = await nmr.evaluate(async () => (window as unknown as {
    nmrResultApi: { saveFile(name: string, filters: { name: string; extensions: string[] }[]): Promise<{ path: string } | null> }
  }).nmrResultApi.saveFile('first.svg', [{ name: 'SVG', extensions: ['svg'] }]))
  expect(target?.path).toBe(first)

  // 另一扇结果窗不能消费这扇窗的授权。
  const other = await openNmr(page, '13C')
  await expect(nmrContent(other).locator('.nmr-shift-label')).toHaveCount(1, { timeout: 90_000 })
  expect(await write(other, first, '<svg xmlns="http://www.w3.org/2000/svg"></svg>', 'utf8')).not.toBe('ok')

  expect(await write(nmr, first, '<svg xmlns="http://www.w3.org/2000/svg"><text>ok</text></svg>', 'utf8')).toBe('ok')
  expect((await readFile(first, 'utf8')).startsWith('<svg')).toBe(true)
  expect(await write(nmr, first, '<svg xmlns="http://www.w3.org/2000/svg"></svg>', 'utf8')).not.toBe('ok')

  // 授权类型必须是选择的图像类型。
  const png = path.join(output, 'second.png')
  await mockSaveDialog(app, png)
  const pngTarget = await nmr.evaluate(async () => (window as unknown as {
    nmrResultApi: { saveFile(name: string, filters: { name: string; extensions: string[] }[]): Promise<{ path: string } | null> }
  }).nmrResultApi.saveFile('second.png', [{ name: 'PNG', extensions: ['png'] }]))
  expect(pngTarget?.path).toBe(png)
  expect(await write(nmr, png, '<svg xmlns="http://www.w3.org/2000/svg"></svg>', 'utf8')).not.toBe('ok')
  expect(await exists(png)).toBe(false)

  const rejected = await nmr.evaluate(async () => {
    try {
      await (window as unknown as { nmrResultApi: { saveFile(name: string, filters: { name: string; extensions: string[] }[]): Promise<unknown> } })
        .nmrResultApi.saveFile('document.mol', [{ name: 'MOL', extensions: ['mol'] }])
      return 'ok'
    } catch (error) {
      return (error as Error).message
    }
  })
  expect(rejected).not.toBe('ok')

  // 结果窗导出不进入应用级共享授权集合。
  expect(await page.evaluate((filePath) => window.desktopApi.isWriteAuthorized(filePath), first)).toBe(false)

  // 正常 UI 导出仍可用，并且关窗会清掉该窗口未消费的授权。
  const uiTarget = path.join(output, 'ui.svg')
  await mockSaveDialog(app, uiTarget)
  await nmr.getByTestId('nmr-export-toggle').click()
  await nmr.getByTestId('nmr-export-svg').click()
  await expect(nmr.getByTestId('nmr-export-message')).toContainText('已导出 SVG')
  expect((await readFile(uiTarget, 'utf8')).startsWith('<svg')).toBe(true)

  const pending = path.join(output, 'pending.svg')
  await mockSaveDialog(app, pending)
  await nmr.evaluate(async () => (window as unknown as {
    nmrResultApi: { saveFile(name: string, filters: { name: string; extensions: string[] }[]): Promise<unknown> }
  }).nmrResultApi.saveFile('pending.svg', [{ name: 'SVG', extensions: ['svg'] }]))
  expect(await probeGrants(app)).toContain(windowId)
  await closeNmrSurface(page, nmr)
  await expect.poll(async () => (await resultWindows(app)).length).toBe(1)
  expect(await probeGrants(app)).not.toContain(windowId)
})

test('B7-09B-R2 保存选择的迟到返回、取消与关窗', async ({}, testInfo) => {
  desktopOnly(testInfo)
  test.setTimeout(300_000)
  const { app: desktop, page } = await launchApp()
  if (!desktop) throw new Error('需要桌面壳')
  const app = desktop
  const output = test.info().outputPath('races')
  await mkdir(output, { recursive: true })
  await prepare(page, 'c1ccccc1', 1.8)
  const nmr = await openNmr(page, '1H')
  await expect(nmrContent(nmr).locator('.nmr-shift-label')).toHaveCount(1, { timeout: 90_000 })
  const other = await openNmr(page, '13C')
  await expect(nmrContent(other).locator('.nmr-shift-label')).toHaveCount(1, { timeout: 90_000 })
  const windowId = (await nativeNmrWindowId(nmr))!
  const otherId = (await nativeNmrWindowId(other))!
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"><text>ok</text></svg>'
  const stale = path.join(output, 'stale.svg')
  const fresh = path.join(output, 'fresh.svg')

  // 同窗两次选择，完成顺序与操作顺序相反：只接受更晚的那次。
  await setSaveControl(app, { delayMs: 900, filePath: stale })
  const firstSlot = await startSave(nmr, 'first.svg', 'svg')
  await setSaveControl(app, { delayMs: 50, filePath: fresh })
  const secondSlot = await startSave(nmr, 'second.svg', 'svg')
  expect((await readSave(nmr, secondSlot))?.path).toBe(fresh)
  await page.waitForTimeout(1200)
  expect(await readSave(nmr, firstSlot)).toBeNull()
  expect(await writeViaApi(nmr, fresh, svg, 'utf8')).toBe('ok')
  expect(await writeViaApi(nmr, stale, svg, 'utf8')).not.toBe('ok')
  expect(await exists(stale)).toBe(false)

  // 两扇结果窗各自导出，互不占用对方的授权。
  const third = path.join(output, 'third.svg')
  await setSaveControl(app, { delayMs: 20, filePath: third })
  const thirdSlot = await startSave(other, 'third.svg', 'svg')
  expect((await readSave(other, thirdSlot))?.path).toBe(third)
  expect(await writeViaApi(other, third, svg, 'utf8')).toBe('ok')
  expect((await readFile(third, 'utf8')).startsWith('<svg')).toBe(true)

  // 取消后不留下授权。
  await setSaveControl(app, { delayMs: 20, cancel: true })
  const cancelSlot = await startSave(nmr, 'cancel.svg', 'svg')
  expect(await readSave(nmr, cancelSlot)).toBeNull()
  expect(await probeGrants(app)).not.toContain(windowId)

  // 对话框未返回就关窗：迟到返回不再登记授权。
  const late = path.join(output, 'late.svg')
  await setSaveControl(app, { delayMs: 800, filePath: late })
  await startSave(other, 'late.svg', 'svg')
  await closeNmrSurface(page, other)
  await expect.poll(async () => (await resultWindows(app)).length).toBe(1)
  await page.waitForTimeout(1000)
  expect(await probeGrants(app)).not.toContain(otherId)
  expect(await exists(late)).toBe(false)
  await setSaveControl(app, null)
})

test('B7-09B-R 英文结果窗：标题、加载、失败、复制、导出、关闭与许可原文', async ({}, testInfo) => {
  desktopOnly(testInfo)
  test.setTimeout(300_000)
  let { page } = await launchApp()
  await selectEnglishForNextLaunch(page)
  await closeApps()
  const relaunched = await launchApp()
  if (!relaunched.app) throw new Error('需要桌面壳')
  const app = relaunched.app
  page = relaunched.page
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')

  await prepare(page, DENSE, 1.8)
  const next = app.waitForEvent('window', { timeout: 60_000 })
  await page.getByRole('button', { name: 'NMR prediction', exact: true }).click({ delay: 550 })
  await page.getByRole('button', { name: '¹³C prediction', exact: true }).click()
  const nmr = await next
  await nmr.waitForLoadState('domcontentloaded').catch(() => undefined)
  await expect(nmr.getByTestId('nmr-loading-text')).toHaveText('Calculating with the Molecular Spectroscopy - NMR (MolSpect-NMR) local engine…', { timeout: 20_000 })
  await expect(nmrContent(nmr).locator('.nmr-shift-label')).toHaveCount(7, { timeout: 90_000 })

  const windowId = (await nativeNmrWindowId(nmr))!
  const title = await app.evaluate(({ BrowserWindow }, id) => BrowserWindow.fromId(id)?.getTitle(), windowId)
  expect(title).toBe('分子谱学-核磁 (MolSpect-NMR)')
  await expect(nmr.getByTestId('nmr-native-title')).toHaveText('¹³C NMR prediction')
  await expect(nmr.getByTestId('nmr-copy-peaks')).toHaveText('Copy peak table')
  await expect(nmr.getByTestId('nmr-export-toggle')).toContainText('Export')
  await expect(nmr.locator('.nmr-native-close')).toHaveCount(0)

  // Explicit simulation for runs without OS clipboard permission. The normal run keeps
  // its original system clipboard assertion. Use a fresh app process for this test.
  const simulate = process.env.MOLDESIGN_TEST_NMR_MEMORY_CLIPBOARD === '1'
  if (simulate) {
    test.info().annotations.push({ type: 'clipboard', description: 'Simulated in the test process, no OS clipboard' })
    await app.evaluate(({ ipcMain, BrowserWindow }, id) => {
      const channel = 'nmr-result:copy-text'
      ipcMain.removeHandler(channel)
      ipcMain.handle(channel, (event, text: string) => {
        if (BrowserWindow.fromWebContents(event.sender)?.id !== id || typeof text !== 'string') throw new Error('Unexpected copy')
        Object.assign(globalThis, { __testNmrPeakTable: text })
      })
    }, windowId)
  }
  await nmr.getByTestId('nmr-copy-peaks').click()
  await expect(nmr.getByTestId('nmr-export-message')).toContainText('Peak table copied to the clipboard.')
  const clipboard = simulate
    ? await app.evaluate(() => (globalThis as unknown as { __testNmrPeakTable: string }).__testNmrPeakTable)
    : await app.evaluate(({ clipboard }) => clipboard.readText())
  expect(clipboard.split(/\r?\n/)[0]).toBe('No.\tδ (ppm)\tConfidence\tMatch level\tSamples\tNotes')

  const target = test.info().outputPath('english.svg')
  await mockSaveDialog(app, target)
  await nmr.getByTestId('nmr-export-toggle').click()
  await nmr.getByTestId('nmr-export-svg').click()
  await expect(nmr.getByTestId('nmr-export-message')).toContainText('Exported SVG file.')
  expect((await readFile(target, 'utf8')).startsWith('<svg')).toBe(true)

  await expect(nmrContent(nmr)).toContainText('Data: NMRShiftDB 2026-03')
  const license = nmrContent(nmr).getByRole('button', { name: 'Data license' })
  await license.click()
  const popover = nmrContent(nmr).locator('.nmr-license-popover')
  await expect(popover).toContainText('Data comes from nmrshiftdb2')
  await expect(popover).toContainText('https://sourceforge.net/p/nmrshiftdb2/code/HEAD/tree/trunk/snapshots/nmrshiftdb2datalicense.txt')
  expect(await popover.locator('pre').textContent()).toContain('nmrshiftdb2 Database License')

  // 失败文案：诊断构建让下一个小窗直接失败，仍按英文显示。
  await app.evaluate(() => (globalThis as unknown as { __nmrResultWindowProbe: { failNextPrediction(): void } }).__nmrResultWindowProbe.failNextPrediction())
  const failedNext = app.waitForEvent('window', { timeout: 60_000 })
  await page.getByRole('button', { name: 'NMR prediction', exact: true }).click({ delay: 550 })
  await page.getByRole('button', { name: '¹H prediction', exact: true }).click()
  const failed = await failedNext
  await expect(failed.getByTestId('nmr-error-text')).toContainText('Prediction failed:')
  await expect(failed.locator('.nmr-loading-body')).toContainText('Retry recalculates the original molecule. To predict a different molecule, return to the document and start a new prediction.')
  await expect(failed.getByTestId('nmr-retry')).toBeVisible()
  await expect(failed.getByTestId('nmr-retry')).toHaveText('Retry')
  await closeNmrSurface(page, failed)
  await expect.poll(async () => (await resultWindows(app)).length).toBe(1)
  await test.info().attach('english-window.png', { body: await nmr.screenshot(), contentType: 'image/png' })
})

for (const fallback of [false, true]) {
  test('乙醇预测单次失败后切换苯酚，同窗重试保留乙醇 ' + (fallback ? '隔离框' : '独立窗'), async ({}, info) => {
    desktopOnly(info)
    const { app, page } = await launchApp()
    if (!app) throw new Error('Missing app')
    await prepare(page, 'CCO', 1.8)
    await app.evaluate((_electron, embedded) => {
      const probe = (globalThis as unknown as { __nmrResultWindowProbe: {
        failNextCreate(): void; failNextPrediction(): void
      } }).__nmrResultWindowProbe
      if (embedded) probe.failNextCreate()
      else probe.failNextPrediction()
    }, fallback)
    if (fallback) await page.evaluate(() => {
      const Original = window.MessageChannel
      window.MessageChannel = new Proxy(Original, { construct(Target, args) {
        const channel = Reflect.construct(Target, args) as MessageChannel
        const worker = channel.port1
        const post = worker.postMessage.bind(worker)
        worker.postMessage = (data: unknown, transfer?: StructuredSerializeOptions | Transferable[]) => {
          const task = data as { kind?: string; id?: number }
          if (task?.kind === 'predict') {
            window.MessageChannel = Original
            queueMicrotask(() => worker.dispatchEvent(new MessageEvent('message', { data: { id: task.id, error: 'once' } })))
          } else if (Array.isArray(transfer)) post(data, transfer)
          else post(data, transfer)
        }
        return channel
      } })
    })
    const surface = fallback ? (await triggerNmr(page, '13C'), page) : await openNmr(page, '13C')
    const host = surface.getByTestId('nmr-modal')
    await expect(host.getByTestId('nmr-retry')).toBeVisible({ timeout: 60000 })
    const id = await host.getAttribute('data-nmr-window-id')
    await page.getByTestId('new-document-tab').click()
    await waitForTabEditor(page, page.getByRole('tab').nth(1))
    await prepare(page, 'c1ccccc1O', 1.2)
    await host.getByTestId('nmr-retry').click()
    await expect(nmrContent(host).locator('.nmr-shift-label')).toHaveCount(2, { timeout: 60000 })
    expect(await host.getAttribute('data-nmr-window-id')).toBe(id)
    await expect(host).toHaveAttribute('data-nmr-nucleus', '13C')
    await expect(nmrContent(host).locator('[data-atom-id]')).toHaveCount(3)
    expect(await page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(7)
  })
}
