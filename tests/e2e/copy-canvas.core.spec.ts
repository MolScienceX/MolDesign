import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { closeApps, expectStructure, launchApp, selectEnglishForNextLaunch, waitForTabEditor } from './helpers'

interface ClipboardState {
  reads: number
  writes: number
  text: string
  ket: string
  officePayloads: Array<{ Ket: string }>
}

type ClipboardWindow = Window & { __copyCanvasState?: ClipboardState }
type ClipboardGlobal = typeof globalThis & { __copyCanvasState?: ClipboardState }

async function installClipboard(page: Page, app?: ElectronApplication): Promise<void> {
  if (app) {
    await app.evaluate(({ ipcMain }) => {
      const state: ClipboardState = { reads: 0, writes: 0, text: 'system-old-text', ket: 'system-old-ket', officePayloads: [] }
      ;(globalThis as ClipboardGlobal).__copyCanvasState = state
      for (const channel of ['clipboard:read-ket', 'clipboard:read-text', 'clipboard:write-text', 'clipboard:fingerprint', 'office:copy']) ipcMain.removeHandler(channel)
      ipcMain.handle('clipboard:read-ket', () => { state.reads += 1; return state.ket })
      ipcMain.handle('clipboard:read-text', () => { state.reads += 1; return state.text })
      ipcMain.handle('clipboard:write-text', (_event, text: string) => { state.writes += 1; state.text = text })
      ipcMain.handle('clipboard:fingerprint', () => 'copy-canvas-mock-fingerprint')
      ipcMain.handle('office:copy', (_event, payload: { Ket: string }) => {
        state.officePayloads.push(payload)
        state.writes += 1
        return 'static'
      })
    })
  } else {
    await page.evaluate(() => {
      const state: ClipboardState = { reads: 0, writes: 0, text: 'system-old-text', ket: 'system-old-ket', officePayloads: [] }
      ;(window as ClipboardWindow).__copyCanvasState = state
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          readText: async () => { state.reads += 1; return state.text },
          writeText: async (text: string) => { state.writes += 1; state.text = text },
        },
      })
    })
  }
  await page.evaluate(() => {
    const state = (window as ClipboardWindow).__copyCanvasState!
    const copy = (event: ClipboardEvent) => {
      const eventTarget = event.target
      const target = eventTarget instanceof HTMLInputElement || eventTarget instanceof HTMLTextAreaElement
        ? eventTarget
        : document.activeElement
      if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) || target.hasAttribute('data-cliparea')) return
      event.preventDefault()
      const start = target.selectionStart ?? 0
      const end = target.selectionEnd ?? start
      const text = target.value.slice(start, end)
      if (state) {
        state.text = text
        state.writes += 1
      } else {
        void window.desktopApi!.writeTextClipboard(text)
      }
    }
    document.addEventListener('copy', copy, true)
  })
}

async function clipboardState(page: Page, app?: ElectronApplication): Promise<ClipboardState> {
  if (app) return app.evaluate(() => (globalThis as ClipboardGlobal).__copyCanvasState!)
  return page.evaluate(() => (window as ClipboardWindow).__copyCanvasState!)
}

async function prepareFixture(page: Page, app?: ElectronApplication) {
  await installClipboard(page, app)
  await page.evaluate(() => window.ketcher!.setMolecule('N'))
  await page.evaluate(() => window.ketcher!.editor.selection('all'))
  await page.keyboard.press('Control+c')
  await expect(page.getByRole('alert')).toContainText('已复制')
  await dismissToast(page)
  const backgroundKet = await page.evaluate(() => window.ketcher!.getKet())
  await page.getByTestId('new-document-tab').click()
  await waitForTabEditor(page, page.getByRole('tab').nth(1))
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  await page.locator('.left-tool-panel').getByTestId('mold-template-0').click()
  await canvas.click({ position: { x: 350, y: 250 } })
  await expectStructure(page, 6, 6)
  await page.getByTestId('mold-atom-O').click()
  await canvas.click({ position: { x: 650, y: 400 } })
  await expectStructure(page, 7, 6)
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await canvas.click({ position: { x: 80, y: 80 } })
  expect(await page.evaluate(() => window.ketcher!.editor.selection())).toBeNull()
  return { backgroundKet, clipboardBefore: await clipboardState(page, app) }
}

async function copyCanvasThroughToolbar(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^复制/ }).first().click({ delay: 550 })
  await page.locator('.toolbar-dropdown').getByRole('button', { name: '复制整张画布', exact: true }).click()
}

async function dismissToast(page: Page): Promise<void> {
  const english = await page.locator('html').getAttribute('lang') === 'en'
  await page.getByRole('button', { name: english ? 'Dismiss notification' : '关闭提示', exact: true }).click()
}

async function selectRing(page: Page): Promise<void> {
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const bonds = canvas.locator('[data-bondid]')
  const box = await bonds.evaluateAll((nodes) => {
    const bounds = nodes.map((node) => node.getBoundingClientRect())
    if (bounds.length === 0) throw new Error('找不到环的键')
    return {
      left: Math.min(...bounds.map((r) => r.left)) - 12,
      right: Math.max(...bounds.map((r) => r.right)) + 12,
      top: Math.min(...bounds.map((r) => r.top)) - 12,
      bottom: Math.max(...bounds.map((r) => r.bottom)) + 12,
    }
  })
  const selected = () => page.evaluate(() => window.ketcher!.editor.selection()?.atoms?.length ?? 0)
  // 电脑快的时候，整个拖框在十几毫秒内发完，偶尔不被当成拖动。和人手一样在按下后稍停，没选中就重拖一次。
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await page.mouse.move(box.left, box.top)
    await page.mouse.down()
    await page.waitForTimeout(60)
    await page.mouse.move(box.right, box.bottom, { steps: 8 })
    await page.mouse.up()
    const done = await expect.poll(selected, { timeout: 2000 }).toBe(6).then(() => true, () => false)
    if (done) return
    await page.mouse.click(box.left - 6, box.top - 6)
  }
  await expect.poll(selected).toBe(6)
}

async function clearSelection(page: Page): Promise<void> {
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  await canvas.click({ position: { x: 80, y: 80 } })
  expect(await page.evaluate(() => window.ketcher!.editor.selection())).toBeNull()
}

async function selectOnlyBracket(page: Page): Promise<void> {
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const bounds = await canvas.boundingBox()
  if (!bounds) throw new Error('画布不可见')
  await page.locator('.left-tool-panel').getByTestId('mold-bracket-square').click()
  await expect(page.locator('.mold-bracket-layer.drawing')).toHaveCount(1)
  await page.mouse.move(bounds.x + 250, bounds.y + 440)
  await page.mouse.down()
  await page.mouse.move(bounds.x + 350, bounds.y + 520, { steps: 5 })
  await page.mouse.up()
  await expect(page.locator('[data-bracket-id]')).toHaveCount(1)
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  const point = await page.locator('[data-bracket-id] path[stroke="transparent"]').first().evaluate((element) => {
    const path = element as SVGPathElement
    const middle = path.getPointAtLength(path.getTotalLength() / 2)
    const matrix = path.getScreenCTM()
    if (!matrix) throw new Error('括号不可见')
    const screen = new DOMPoint(middle.x, middle.y).matrixTransform(matrix)
    return { x: screen.x, y: screen.y }
  })
  await page.mouse.click(point.x, point.y)
  await expect(page.locator('.bracket-path.selected')).toHaveCount(2)
  expect(await page.evaluate(() => window.ketcher!.editor.selection())).toBeNull()
}

async function openEnglishCopyMenu(page: Page, command: 'copy' | 'cut'): Promise<void> {
  await page.getByRole('button', { name: '≡ Menu' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: 'Edit' }).click()
  const editMenu = page.locator('.menu-command-list')
  if (command === 'cut') {
    await editMenu.getByRole('button', { name: /^Cut( Ctrl\+X)?$/ }).click()
    return
  }
  const copyGroup = editMenu.getByRole('button', { name: /^Copy ▸$/ })
  if (await copyGroup.count()) await copyGroup.click()
  await editMenu.getByRole('button', { name: /^Copy( Ctrl\+C)?$/ }).first().click()
}

test.afterEach(closeApps)

test('无选区复制和剪切只提示一次并保留两份旧剪贴板与图稿', async () => {
  const { app, page } = await launchApp()
  const { clipboardBefore } = await prepareFixture(page, app)
  const ketBefore = await page.evaluate(() => window.ketcher!.getKet())
  const historyBefore = await page.evaluate(() => window.ketcher!.editor.historyPtr)
  const actions: Array<() => Promise<void>> = [
    () => page.keyboard.press('Control+c'),
    async () => {
      await page.getByRole('button', { name: /^复制/ }).first().click({ delay: 550 })
      await page.locator('.toolbar-dropdown').getByRole('button', { name: /^复制( Ctrl\+C)?$/ }).first().click()
    },
    async () => {
      await page.getByRole('button', { name: '≡ 菜单' }).click()
      await page.locator('.menu-primary').getByRole('button', { name: '编辑' }).click()
      const editMenu = page.locator('.menu-command-list')
      const copyGroup = editMenu.getByRole('button', { name: /^复制 ▸$/ })
      if (await copyGroup.count()) await copyGroup.click()
      await editMenu.getByRole('button', { name: /^复制( Ctrl\+C)?$/ }).first().click()
    },
  ]
  if (app) actions.push(async () => {
    await app.evaluate(({ BrowserWindow, Menu }) => {
      const item = Menu.getApplicationMenu()?.getMenuItemById('office-copy')
      const window = BrowserWindow.getAllWindows()[0]
      item!.click!(item, window, {})
    })
  })
  for (const action of actions) {
    await action()
    await expect(page.getByRole('alert').locator('.toast-text')).toHaveText('提示未选中任何对象，可按 Ctrl+A 全选后再复制')
    await expect(page.getByRole('alert')).toHaveCount(1)
    expect(await clipboardState(page, app)).toEqual(clipboardBefore)
    expect(await page.evaluate(() => window.ketcher!.getKet())).toBe(ketBefore)
    expect(await page.evaluate(() => window.ketcher!.editor.historyPtr)).toBe(historyBefore)
    await dismissToast(page)
  }
  await page.getByRole('button', { name: /^剪切/ }).first().click()
  await expect(page.getByRole('alert').locator('.toast-text')).toHaveText('提示未选中任何对象，可按 Ctrl+A 全选后再剪切')
  await expect(page.getByRole('alert')).toHaveCount(1)
  expect(await clipboardState(page, app)).toEqual(clipboardBefore)
  expect(await page.evaluate(() => window.ketcher!.getKet())).toBe(ketBefore)
})

test('英文无选区复制和剪切在按键及实际菜单各提示一次且不改状态', async () => {
  let { app, page } = await launchApp()
  await selectEnglishForNextLaunch(page)
  if (app) {
    await closeApps()
    ;({ app, page } = await launchApp())
  } else {
    page.once('dialog', (dialog) => dialog.accept())
    await page.reload()
    await expect(page.getByTestId('editor-status')).toHaveText('Molecular structure editor ready', { timeout: 45_000 })
  }
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  const { backgroundKet, clipboardBefore } = await prepareFixture(page, app)
  const before = await page.evaluate(() => ({
    ket: window.ketcher!.getKet(),
    history: window.ketcher!.editor.historyPtr,
    selection: window.ketcher!.editor.selection(),
    dirty: document.querySelector('.document-tab.active .document-tab-name')?.textContent,
  }))
  const actions: Array<{ message: string; run: () => Promise<void> }> = [
    { message: 'No objects selected. Press Ctrl+A to select all before copying.', run: () => page.keyboard.press('Control+c') },
    { message: 'No objects selected. Press Ctrl+A to select all before copying.', run: () => openEnglishCopyMenu(page, 'copy') },
    { message: 'No objects selected. Press Ctrl+A to select all before cutting.', run: () => page.keyboard.press('Control+x') },
    { message: 'No objects selected. Press Ctrl+A to select all before cutting.', run: () => openEnglishCopyMenu(page, 'cut') },
  ]
  for (const action of actions) {
    await action.run()
    await expect(page.getByRole('alert').locator('.toast-text')).toContainText(action.message)
    await expect(page.getByRole('alert')).toHaveCount(1)
    expect(await clipboardState(page, app)).toEqual(clipboardBefore)
    expect(await page.evaluate(() => ({
      ket: window.ketcher!.getKet(),
      history: window.ketcher!.editor.historyPtr,
      selection: window.ketcher!.editor.selection(),
      dirty: document.querySelector('.document-tab.active .document-tab-name')?.textContent,
    }))).toEqual(before)
    await dismissToast(page)
  }
  await page.locator('.document-tab-name').first().click()
  await waitForTabEditor(page, page.getByRole('tab').first())
  expect(await page.evaluate(() => window.ketcher!.getKet())).toBe(backgroundKet)
})

test('仅选中独立括号复制不误报无选区并保留源图稿和后台', async () => {
  const { app, page } = await launchApp()
  const { backgroundKet, clipboardBefore } = await prepareFixture(page, app)
  await selectOnlyBracket(page)
  const before = await page.evaluate(() => ({
    ket: window.ketcher!.getKet(),
    history: window.ketcher!.editor.historyPtr,
    dirty: document.querySelector('.document-tab.active .document-tab-name')?.textContent,
  }))
  await page.keyboard.press('Control+c')
  await expect(page.getByRole('alert')).toContainText('已复制')
  await expect(page.getByRole('alert')).toHaveCount(1)
  const clipboardAfter = await clipboardState(page, app)
  if (app) {
    const copied = JSON.parse(clipboardAfter.officePayloads.at(-1)!.Ket)
    expect(copied.root.nodes).toHaveLength(0)
  }
  expect(clipboardAfter.reads).toBe(clipboardBefore.reads)
  expect(clipboardAfter.text).toBe(clipboardBefore.text)
  expect(clipboardAfter.ket).toBe(clipboardBefore.ket)
  expect(clipboardAfter.writes).toBe(clipboardBefore.writes + (app ? 1 : 0))
  expect(await page.evaluate(() => ({
    ket: window.ketcher!.getKet(),
    history: window.ketcher!.editor.historyPtr,
    dirty: document.querySelector('.document-tab.active .document-tab-name')?.textContent,
  }))).toEqual(before)
  await expect(page.locator('.bracket-path.selected')).toHaveCount(2)
  await dismissToast(page)

  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const bounds = await canvas.boundingBox()
  if (!bounds) throw new Error('画布不可见')
  await page.mouse.move(bounds.x + 800, bounds.y + 600)
  await page.keyboard.press('Control+v')
  await expectStructure(page, 7, 6)
  await expect(page.locator('[data-bracket-id]')).toHaveCount(2)
  await page.locator('.document-tab-name').first().click()
  await waitForTabEditor(page, page.getByRole('tab').first())
  expect(await page.evaluate(() => window.ketcher!.getKet())).toBe(backgroundKet)
})

test('选区复制只含一处，独立整图命令包含两处且不改历史选区或后台', async () => {
  const { app, page } = await launchApp()
  const { backgroundKet } = await prepareFixture(page, app)
  await selectRing(page)
  const ringBondId = await page.evaluate(() => window.ketcher!.editor.selection()!.bonds![0])
  const ringBond = page.locator(`[data-ketcher-editor]:visible [data-bondid="${ringBondId}"]`).first()
  const original = await ringBond.boundingBox()
  if (!original) throw new Error('所选环须在当前视口内')
  const expectRingInPlace = async () => {
    const current = await ringBond.boundingBox()
    expect(current).not.toBeNull()
    expect(current!.x).toBeCloseTo(original.x, 1)
    expect(current!.y).toBeCloseTo(original.y, 1)
  }
  await page.keyboard.press('Control+c')
  await expect(page.getByRole('alert')).toContainText('已复制')
  await dismissToast(page)
  await clearSelection(page)
  await page.keyboard.press('Control+v')
  await expectStructure(page, 13, 12)
  await expectRingInPlace()

  await page.keyboard.press('Control+z')
  await expectStructure(page, 7, 6)
  await expectRingInPlace()
  await selectRing(page)
  const before = await page.evaluate(() => ({
    ket: window.ketcher!.getKet(),
    history: window.ketcher!.editor.historyPtr,
    selection: window.ketcher!.editor.selection(),
    dirty: document.querySelector('.document-tab.active .document-tab-name')?.textContent,
  }))
  await copyCanvasThroughToolbar(page)
  await expect(page.getByRole('alert')).toContainText('已复制')
  await dismissToast(page)
  expect(await page.evaluate(() => ({
    ket: window.ketcher!.getKet(),
    history: window.ketcher!.editor.historyPtr,
    selection: window.ketcher!.editor.selection(),
    dirty: document.querySelector('.document-tab.active .document-tab-name')?.textContent,
  }))).toEqual({ ket: before.ket, history: before.history, selection: before.selection, dirty: before.dirty })
  await clearSelection(page)
  await page.keyboard.press('Control+v')
  await expectStructure(page, 14, 12)
  await page.locator('.document-tab-name').first().click()
  await waitForTabEditor(page, page.getByRole('tab').first())
  expect(await page.evaluate(() => window.ketcher!.getKet())).toBe(backgroundKet)
  if (app) {
    const state = await clipboardState(page, app)
    expect(state.officePayloads.length).toBeGreaterThan(0)
    expect(state.officePayloads.at(-1)?.Ket).toContain('mol1')
  }
})

test('空画布整图复制可粘贴为空，文本框仍只复制文字', async () => {
  const { app, page } = await launchApp()
  await prepareFixture(page, app)
  await page.getByTestId('new-document-tab').click()
  await waitForTabEditor(page, page.getByRole('tab').nth(2))
  await copyCanvasThroughToolbar(page)
  await expect(page.getByRole('alert')).toContainText('已复制')
  await dismissToast(page)
  await page.keyboard.press('Control+v')
  await expectStructure(page, 0, 0)

  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: '文件' }).click()
  await page.locator('.menu-command-list').getByRole('button', { name: /^转化/ }).click()
  const input = page.getByRole('textbox', { name: '结构文本' })
  await input.fill('CCO')
  await input.press('Control+a')
  await input.press('Control+c')
  const state = await clipboardState(page, app)
  expect(state.text).toBe('CCO')
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('切标签后的迟到复制结果不写成功，失败不修改源图稿', async () => {
  const { app, page } = await launchApp()
  test.skip(!app, 'Electron 主进程延迟与失败模拟')
  await prepareFixture(page, app)
  await selectRing(page)
  await app!.evaluate(({ ipcMain }) => {
    const state = (globalThis as ClipboardGlobal).__copyCanvasState!
    ipcMain.removeHandler('office:copy')
    ipcMain.handle('office:copy', (_event, payload: { Ket: string }) => {
      state.officePayloads.push(payload)
      return new Promise<string>((resolve) => {
        ;(globalThis as ClipboardGlobal & { __releaseOfficeCopy?: () => void }).__releaseOfficeCopy = () => resolve('static')
      })
    })
  })
  await copyCanvasThroughToolbar(page)
  await expect.poll(() => app!.evaluate(() => Boolean((globalThis as ClipboardGlobal & { __releaseOfficeCopy?: unknown }).__releaseOfficeCopy))).toBe(true)
  const before = await page.evaluate(() => window.ketcher!.getKet())
  await page.locator('.document-tab-name').first().click()
  await waitForTabEditor(page, page.getByRole('tab').first())
  await app!.evaluate(() => (globalThis as ClipboardGlobal & { __releaseOfficeCopy: () => void }).__releaseOfficeCopy())
  await expect(page.getByRole('alert')).toContainText('文档或选区已更改')
  await dismissToast(page)
  await page.locator('.document-tab-name').nth(1).click()
  await waitForTabEditor(page, page.getByRole('tab').nth(1))
  expect(await page.evaluate(() => window.ketcher!.getKet())).toBe(before)

  await app!.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('office:copy')
    ipcMain.handle('office:copy', () => { throw new Error('模拟复制失败') })
  })
  await selectRing(page)
  await copyCanvasThroughToolbar(page)
  await expect(page.getByRole('alert')).toContainText('模拟复制失败')
  expect(await page.evaluate(() => window.ketcher!.getKet())).toBe(before)
})
