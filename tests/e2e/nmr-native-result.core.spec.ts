import { nmrContent } from './helpers'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { closeApps, closeNmrSurface, controlNativeNmrWindow, launchApp, nativeNmrWindowId, openNmr } from './helpers'

test.afterEach(closeApps)

const DENSE = 'CCc1ccc(C)cc1'

function desktopOnly(testInfo: { project: { name: string } }): void {
  test.skip(testInfo.project.name !== 'electron-core', '独立只读结果窗只在桌面壳交付；生产 Web 保留工作区内窗口')
}

interface WindowSnapshot { id: number; nucleus: string; bounds: { x: number; y: number; width: number; height: number } }

async function resultWindows(app: ElectronApplication): Promise<WindowSnapshot[]> {
  return app.evaluate(() => (globalThis as unknown as {
    __nmrResultWindowProbe: { windows(): WindowSnapshot[] }
  }).__nmrResultWindowProbe.windows())
}

async function mainWindow(app: ElectronApplication): Promise<{ id: number; bounds: WindowSnapshot['bounds'] }> {
  const resultIds = (await resultWindows(app)).map(window => window.id)
  const [main] = await app.evaluate(({ BrowserWindow }, excluded) => BrowserWindow
    .getAllWindows()
    .filter(window => !excluded.includes(window.id))
    .map(window => ({ id: window.id, bounds: window.getBounds() })), resultIds)
  return main
}

async function setBounds(app: ElectronApplication, id: number, bounds: Partial<WindowSnapshot['bounds']>): Promise<WindowSnapshot['bounds']> {
  return app.evaluate(({ BrowserWindow }, payload) => {
    const window = BrowserWindow.fromId(payload.id)
    if (!window) throw new Error(`找不到结果窗 ${payload.id}`)
    window.setBounds({ ...window.getBounds(), ...payload.bounds })
    return window.getBounds()
  }, { id, bounds })
}

async function prepareDocument(page: Page, smiles: string): Promise<void> {
  await page.evaluate((value) => window.ketcher!.setMolecule(value), smiles)
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await page.evaluate(() => window.ketcher!.editor.selection('all'))
}

async function shiftLabels(page: Page): Promise<string[]> {
  return nmrContent(page).locator('.nmr-shift-label').evaluateAll(nodes => nodes.map(node => node.childNodes[0]?.textContent ?? ''))
}

test('B7-09B 独立结果窗：真实核种入口、移出主窗、独立调宽调高', async ({}, testInfo) => {
  desktopOnly(testInfo)
  test.setTimeout(240_000)
  const { app: desktop, page } = await launchApp()
  if (!desktop) throw new Error('独立结果窗用例需要桌面壳')
  const app = desktop
  await page.setViewportSize({ width: 1440, height: 900 })
  await prepareDocument(page, DENSE)

  const nmr = await openNmr(page, '1H')
  expect(nmr).not.toBe(page)
  const modal = nmr.getByTestId('nmr-modal')
  await expect(modal).toBeVisible({ timeout: 30_000 })
  await expect(nmrContent(nmr).locator('.nmr-shift-label')).toHaveCount(5, { timeout: 90_000 })
  expect(await shiftLabels(nmr)).toEqual(['1.21', '2.33', '2.60', '7.16', '7.50'])
  // 主窗里不再出现工作区内的核磁窗口。
  expect(await page.locator('[data-nmr-window-id]').count()).toBe(0)

  const [result] = await resultWindows(app)
  expect(result.nucleus).toBe('1H')
  const main = await mainWindow(app)
  expect(result.id).not.toBe(main.id)
  const before = result.bounds

  // 移到主窗右侧之外，并以系统窗口 API 改宽、改高（标题栏/边缘手势见交付报告的口径）。
  const moved = await setBounds(app, result.id, {
    x: main.bounds.x + main.bounds.width - 120,
    y: main.bounds.y + 40,
    width: 760,
    height: 600,
  })
  expect(moved.x + moved.width).toBeGreaterThan(main.bounds.x + main.bounds.width)
  expect(moved.width).toBe(760)
  expect(moved.height).toBe(600)

  const resized = await setBounds(app, result.id, { width: 620, height: 720 })
  expect(resized.width).toBe(620)
  expect(resized.height).toBe(720)
  await nmr.waitForTimeout(200)
  await expect(nmrContent(nmr).locator('.nmr-shift-label')).toHaveCount(5)
  await expect(nmrContent(nmr).locator('.nmr-spectrum')).toBeVisible()
  expect(await nmrContent(nmr).locator('.nmr-axis').count()).toBeGreaterThan(0)
  await expect(modal.locator('.nmr-native-close')).toHaveCount(0)
  const inside = await nmrContent(nmr).evaluate(() => {
    const frame = document.querySelector('.nmr-structure')!.getBoundingClientRect()
    const labels = [...document.querySelectorAll('.nmr-shift-label')].map(node => node.getBoundingClientRect())
    return labels.every(label => label.left >= frame.left - 0.5 && label.top >= frame.top - 0.5
      && label.right <= frame.right + 0.5 && label.bottom <= frame.bottom + 0.5)
  })
  expect(inside, '标签在结构区内').toBe(true)

  // 窄窗下关闭入口仍可见，谱轴与标签保留。
  const narrow = await setBounds(app, result.id, { width: 460, height: 420 })
  expect(narrow.width).toBe(460)
  await nmr.waitForTimeout(200)
  await expect(modal.locator('.nmr-native-close')).toHaveCount(0)
  await expect(nmrContent(nmr).locator('.nmr-shift-label')).toHaveCount(5)
  await test.info().attach('native-1H-resized.png', { body: await nmr.screenshot(), contentType: 'image/png' })
  await test.info().attach('native-window-bounds.json', {
    body: JSON.stringify({ main: main.bounds, before, moved, resized, narrow }, null, 2),
    contentType: 'application/json',
  })
})

test('B7-09B 两份图稿：每窗固定打开时快照，关一窗不影响另一窗', async ({}, testInfo) => {
  desktopOnly(testInfo)
  test.setTimeout(300_000)
  const { app: desktop, page } = await launchApp()
  if (!desktop) throw new Error('独立结果窗用例需要桌面壳')
  const app = desktop
  await prepareDocument(page, DENSE)
  const proton = await openNmr(page, '1H')
  await expect(nmrContent(proton).locator('.nmr-shift-label')).toHaveCount(5, { timeout: 90_000 })
  const protonStructure = await nmrContent(proton).locator('.nmr-structure svg').evaluate(svg => svg.outerHTML)

  // B 稿：换成另一份结构并重新框选，¹³C 窗读取 B。
  await prepareDocument(page, 'CCO')
  const carbon = await openNmr(page, '13C')
  await expect(nmrContent(carbon).locator('.nmr-shift-label')).toHaveCount(2, { timeout: 90_000 })
  expect(await resultWindows(app)).toHaveLength(2)
  const protonId = await nativeNmrWindowId(proton)
  const carbonId = await nativeNmrWindowId(carbon)
  if (protonId === null || carbonId === null) throw new Error('结果窗缺少真实窗口标识')
  const focusedIds = () => app.evaluate(({ BrowserWindow }) => BrowserWindow
    .getAllWindows()
    .filter(window => window.isFocused())
    .map(window => window.id))
  // 新窗获得焦点；把焦点交回 ¹H 窗后由它持有（两窗各自可聚焦）。
  await expect.poll(focusedIds).toEqual([carbonId])
  expect((await controlNativeNmrWindow(page, protonId, 'focus')).focused).toBe(true)
  await expect.poll(focusedIds).toEqual([protonId])
  await controlNativeNmrWindow(page, carbonId, 'focus')
  expect(await proton.locator('[data-nmr-nucleus]').getAttribute('data-nmr-nucleus')).toBe('1H')
  expect(await carbon.locator('[data-nmr-nucleus]').getAttribute('data-nmr-nucleus')).toBe('13C')
  expect((await shiftLabels(proton)).length).toBe(5)
  expect(await shiftLabels(carbon)).not.toEqual(await shiftLabels(proton))

  // 主稿继续编辑/清空，两扇结果窗都保持各自快照。
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  await page.waitForTimeout(300)
  expect(await nmrContent(proton).locator('.nmr-structure svg').evaluate(svg => svg.outerHTML)).toBe(protonStructure)
  expect(await shiftLabels(proton)).toHaveLength(5)
  expect(await shiftLabels(carbon)).toHaveLength(2)

  // 关闭 ¹³C 窗，¹H 窗不受影响。
  await closeNmrSurface(page, carbon)
  await expect.poll(async () => (await resultWindows(app)).length).toBe(1)
  await expect(nmrContent(proton).locator('.nmr-shift-label')).toHaveCount(5)
  const remaining = await resultWindows(app)
  expect(remaining[0].nucleus).toBe('1H')
  expect(await page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(6)

  // 关闭最后一扇，主窗仍在且图稿未变。
  await closeNmrSurface(page, proton)
  await expect.poll(async () => (await resultWindows(app)).length).toBe(0)
  await expect(page.getByTestId('editor-status')).toHaveText('分子结构编辑器已就绪')
  expect(await page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(6)
})

test('B7-09B 登记接口：同签名回调在创建时登记、关闭时注销', async ({}, testInfo) => {
  desktopOnly(testInfo)
  test.setTimeout(240_000)
  const { app: desktop, page } = await launchApp()
  if (!desktop) throw new Error('独立结果窗用例需要桌面壳')
  const app = desktop
  await prepareDocument(page, 'c1ccccc1')
  await app.evaluate(() => {
    const host = globalThis as unknown as { __registrationEvents: [string, number][]; __nmrResultWindowProbe: { attach(register: (id: number) => () => void): number[] } }
    host.__registrationEvents = []
    host.__nmrResultWindowProbe.attach((windowId: number) => {
      host.__registrationEvents.push(['register', windowId])
      return () => { host.__registrationEvents.push(['unregister', windowId]) }
    })
  })
  const nmr = await openNmr(page, '1H')
  await expect(nmrContent(nmr).locator('.nmr-shift-label')).toHaveCount(1, { timeout: 90_000 })
  const [result] = await resultWindows(app)
  const events = await app.evaluate(() => (globalThis as unknown as { __registrationEvents: [string, number][] }).__registrationEvents)
  expect(events).toEqual([['register', result.id]])
  await closeNmrSurface(page, nmr)
  await expect.poll(async () => (await resultWindows(app)).length).toBe(0)
  const after = await app.evaluate(() => (globalThis as unknown as { __registrationEvents: [string, number][] }).__registrationEvents)
  expect(after).toEqual([['register', result.id], ['unregister', result.id]])
})

test('B7-09B 只读边界：无桌面文档通道，复制峰表与导出仍走真实对话框', async ({}, testInfo) => {
  desktopOnly(testInfo)
  test.setTimeout(300_000)
  const { app: desktop, page } = await launchApp()
  if (!desktop) throw new Error('独立结果窗用例需要桌面壳')
  const app = desktop
  await prepareDocument(page, 'c1ccccc1')
  const nmr = await openNmr(page, '1H')
  const modal = nmr.getByTestId('nmr-modal')
  await expect(nmrContent(nmr).locator('.nmr-shift-label')).toHaveCount(1, { timeout: 90_000 })
  const surface = await nmr.evaluate(() => ({
    desktopApi: typeof (window as unknown as { desktopApi?: unknown }).desktopApi,
    resultApi: typeof (window as unknown as { nmrResultApi?: unknown }).nmrResultApi,
    ketcher: typeof (window as unknown as { ketcher?: unknown }).ketcher,
  }))
  expect(surface).toEqual({ desktopApi: 'undefined', resultApi: 'object', ketcher: 'undefined' })

  await modal.getByTestId('nmr-copy-peaks').click()
  await expect(modal.getByTestId('nmr-export-message')).toContainText('峰表已复制')
  const clipboard = await app.evaluate(({ clipboard }) => clipboard.readText())
  expect(clipboard.split(/\r?\n/)[0]).toBe('序号\tδ (ppm)\t可信度\t匹配层\t样本数\t备注')
  expect(clipboard).toContain('7.36')

  for (const format of ['svg', 'png'] as const) {
    const target = test.info().outputPath(`native-${format}.${format}`)
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath, filterIndex: 1 })
    }, target)
    await modal.getByTestId('nmr-export-toggle').click()
    await modal.getByTestId(`nmr-export-${format}`).click()
    await expect(modal.getByTestId('nmr-export-message')).toContainText(`已导出 ${format.toUpperCase()}`)
    const bytes = await readFile(target)
    if (format === 'svg') {
      expect(bytes.toString('utf8').startsWith('<svg')).toBe(true)
      expect(bytes.toString('utf8')).toContain('Data: NMRShiftDB 2026-03 · nmrshiftdb2 Database License')
    } else {
      expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
      expect(bytes.readUInt32BE(16)).toBe(1800)
      expect(bytes.readUInt32BE(20)).toBe(1544)
    }
  }

  // 取消保存：不写文件、不提示已导出。
  const cancelled = path.join(test.info().outputPath('native-cancelled.svg'))
  await app.evaluate(({ dialog }) => {
    dialog.showSaveDialog = async () => ({ canceled: true, filePath: '', filterIndex: 1 })
  })
  await modal.getByTestId('nmr-export-toggle').click()
  await modal.getByTestId('nmr-export-svg').click()
  await nmr.waitForTimeout(300)
  await expect(modal.getByTestId('nmr-export-message')).toHaveCount(0)
  await expect(readFile(cancelled)).rejects.toMatchObject({ code: 'ENOENT' })
})

test('B7-09B 迟到预测与关闭：计算中关窗不留新窗，重开仍可预测', async ({}, testInfo) => {
  desktopOnly(testInfo)
  test.setTimeout(240_000)
  const { app: desktop, page } = await launchApp()
  if (!desktop) throw new Error('独立结果窗用例需要桌面壳')
  const app = desktop
  await prepareDocument(page, DENSE)
  const first = await openNmr(page, '1H')
  await expect(first.getByTestId('nmr-modal')).toBeVisible({ timeout: 30_000 })
  // 尚在加载态立即关闭，模拟计算中关窗。
  await closeNmrSurface(page, first)
  await expect.poll(async () => (await resultWindows(app)).length).toBe(0)
  await page.waitForTimeout(1500)
  expect(await resultWindows(app)).toHaveLength(0)
  expect(await page.locator('[data-nmr-window-id]').count()).toBe(0)

  const second = await openNmr(page, '1H')
  await expect(nmrContent(second).locator('.nmr-shift-label')).toHaveCount(5, { timeout: 90_000 })
  expect(await resultWindows(app)).toHaveLength(1)
})

test('B7-09B 主窗取消关闭保留结果窗，正常退出清理全部窗口', async ({}, testInfo) => {
  desktopOnly(testInfo)
  test.setTimeout(240_000)
  const { app: desktop, page } = await launchApp()
  if (!desktop) throw new Error('独立结果窗用例需要桌面壳')
  const app = desktop
  await prepareDocument(page, DENSE)
  const nmr = await openNmr(page, '1H')
  await expect(nmrContent(nmr).locator('.nmr-shift-label')).toHaveCount(5, { timeout: 90_000 })

  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async () => ({ response: 2, checkboxChecked: false })
  })
  await page.evaluate(() => window.desktopApi.windowControl('close'))
  await page.waitForTimeout(800)
  expect(await resultWindows(app)).toHaveLength(1)
  await expect(nmrContent(nmr).locator('.nmr-shift-label')).toHaveCount(5)
  await expect(page.getByTestId('editor-status')).toHaveText('分子结构编辑器已就绪')
})
