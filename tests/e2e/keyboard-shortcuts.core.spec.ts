import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { closeApps, expectStructure, isBrowser, launchApp, mockSaveDialog, saveThroughToolbar, waitForTabEditor, continueFromSavedCopy } from './helpers'

interface DialogCounts {
  open: number
  save: number
}

type DialogGlobal = typeof globalThis & { __shortcutDialogCounts?: DialogCounts }

async function prepareTwoDocuments(page: Page, app?: ElectronApplication) {
  if (app) await mockSaveDialog(app, test.info().outputPath('a.mold'), 'mold')
  const downloading = app ? undefined : page.waitForEvent('download')
  await saveThroughToolbar(page)
  if (downloading) {
    const dialog = page.getByRole('dialog', { name: '保存文件' })
    await dialog.locator('input[name="filename"]').fill('a.mold')
    await dialog.getByRole('button', { name: '下载', exact: true }).click()
    await (await downloading).saveAs(test.info().outputPath('a.mold'))
  }
  await continueFromSavedCopy(page, test.info().outputPath('a.mold'))
  const tabA = page.getByRole('tab').first()
  await expect(page).toHaveTitle('a.mold - 分子设计（MolDesign）')
  await expect(page.locator('.toolbar-dropdown')).toHaveCount(0)
  await expect(tabA).not.toContainText('*')
  await page.getByTestId('new-document-tab').click()
  const tabB = page.getByRole('tab').nth(1)
  await waitForTabEditor(page, tabB)
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  await page.locator('.left-tool-panel').getByTestId('mold-template-0').click()
  await canvas.click({ position: { x: 350, y: 250 } })
  await expectStructure(page, 6, 6)
  await page.getByTestId('mold-atom-O').click()
  await canvas.click({ position: { x: 600, y: 400 } })
  await expectStructure(page, 7, 6)
  await expect(tabB).toContainText('*')
  return { tabA, tabB }
}

async function draftCount(page: Page): Promise<number> {
  return page.evaluate(() => new Promise<number>((resolve, reject) => {
    const open = indexedDB.open('moldesign-recovery', 2)
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      if (!db.objectStoreNames.contains('tab-drafts')) { db.close(); resolve(0); return }
      const transaction = db.transaction('tab-drafts')
      const count = transaction.objectStore('tab-drafts').count()
      count.onsuccess = () => { resolve(count.result); db.close() }
      count.onerror = () => { reject(count.error); db.close() }
    }
  }))
}

async function mockCancelDialogs(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ dialog }) => {
    const target = globalThis as DialogGlobal
    target.__shortcutDialogCounts = { open: 0, save: 0 }
    dialog.showOpenDialog = async () => {
      target.__shortcutDialogCounts!.open += 1
      return { canceled: true, filePaths: [] }
    }
    dialog.showSaveDialog = async () => {
      target.__shortcutDialogCounts!.save += 1
      return { canceled: true, filePath: '', filterIndex: 1 }
    }
  })
}

async function dialogCounts(app: ElectronApplication): Promise<DialogCounts> {
  return app.evaluate(() => (globalThis as DialogGlobal).__shortcutDialogCounts!)
}

async function nativeMenuAction(app: ElectronApplication, id: string): Promise<void> {
  await app.evaluate(({ BrowserWindow, Menu }, action) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById(action)
    const window = BrowserWindow.getAllWindows()[0]
    if (!item?.click || !window) throw new Error(`原生菜单项不可用：${action}`)
    item.click(item, window, {})
  }, id)
}

async function openSettingsThroughAppMenu(page: Page): Promise<void> {
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: /^工具/ }).click()
  await page.locator('.menu-command-list').getByRole('button', { name: /^设置/ }).click()
}

async function switchDocumentThroughMenu(page: Page, name: '下一个标签' | '上一个标签'): Promise<void> {
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: '窗口' }).click()
  await page.locator('.menu-command-list').getByRole('button', { name }).click()
}

async function closeCurrentDocument(page: Page, app?: ElectronApplication): Promise<void> {
  if (app) {
    await page.keyboard.press('Control+w')
    return
  }
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: '文件' }).click()
  await page.locator('.menu-command-list').getByRole('button', { name: /^关闭标签页/ }).click()
}

test.afterEach(closeApps)

test('Ctrl+Tab 切图稿，Ctrl+N 新建一次，Ctrl+W 只关闭当前图稿', async () => {
  const { app, page } = await launchApp()
  const { tabA, tabB } = await prepareTwoDocuments(page, app)
  const ketB = await page.evaluate(() => window.ketcher!.getKet())
  if (app) await page.keyboard.press('Control+Tab')
  else await switchDocumentThroughMenu(page, '下一个标签')
  await expect(tabA).toHaveAttribute('aria-selected', 'true')
  await waitForTabEditor(page, tabA)
  if (app) await page.keyboard.press('Control+Shift+Tab')
  else await switchDocumentThroughMenu(page, '上一个标签')
  await expect(tabB).toHaveAttribute('aria-selected', 'true')
  await waitForTabEditor(page, tabB)
  expect(await page.evaluate(() => window.ketcher!.getKet())).toBe(ketB)
  if (app) {
    await page.keyboard.press('Control+n')
    await expect(page.getByRole('tab')).toHaveCount(3)
    const created = page.getByRole('tab').nth(2)
    await waitForTabEditor(page, created)
    await expectStructure(page, 0, 0)
    await page.keyboard.press('Control+w')
    await expect(page.getByRole('tab')).toHaveCount(2)
    await expect(tabB).toHaveAttribute('aria-selected', 'true')
    await waitForTabEditor(page, tabB)
    expect(await page.evaluate(() => window.ketcher!.getKet())).toBe(ketB)
  }
  console.log(`标签键位 ${JSON.stringify({ shell: isBrowser() ? 'web' : 'electron', tabs: await page.getByRole('tab').count() })}`)
})

test('Web 合成保留键不被应用占用，图稿和标签不变', async () => {
  test.skip(!isBrowser(), '仅 Web 的浏览器保留键分支')
  const { page } = await launchApp()
  await prepareTwoDocuments(page)
  const before = await page.evaluate(async () => ({ ket: await window.ketcher!.getKet(), tabs: document.querySelectorAll('.document-tab').length }))
  for (const [key, code, shiftKey] of [['n', 'KeyN', false], ['w', 'KeyW', false], ['Tab', 'Tab', false], ['Tab', 'Tab', true]] as const) {
    const prevented = await page.evaluate(({ key, code, shiftKey }) => {
      const event = new KeyboardEvent('keydown', { key, code, ctrlKey: true, shiftKey, bubbles: true, cancelable: true })
      document.querySelector('.document-tab.active')?.dispatchEvent(event)
      return event.defaultPrevented
    }, { key, code, shiftKey })
    expect(prevented, `${code} 不应被应用 preventDefault`).toBe(false)
  }
  expect(await page.evaluate(async () => ({ ket: await window.ketcher!.getKet(), tabs: document.querySelectorAll('.document-tab').length }))).toEqual(before)
})

test('文件、设置、结构检查按键及应用和原生菜单各触发一次', async () => {
  const { app, page } = await launchApp()
  const { tabA, tabB } = await prepareTwoDocuments(page, app)
  const before = await page.evaluate(() => window.ketcher!.getKet())
  if (app) await mockCancelDialogs(app)

  const chooser = app ? undefined : page.waitForEvent('filechooser')
  await page.keyboard.press('Control+o')
  if (chooser) await (await chooser).setFiles([])
  if (app) expect((await dialogCounts(app)).open).toBe(1)
  await expect(page.getByRole('tab')).toHaveCount(2)

  for (const key of ['Control+s', 'Control+Shift+s']) {
    await page.keyboard.press(key)
    if (app) expect((await dialogCounts(app)).save).toBe(key === 'Control+s' ? 1 : 2)
    else {
      const save = page.getByRole('dialog', { name: '保存文件' })
      await expect(save).toBeVisible()
      await save.getByRole('button', { name: '取消', exact: true }).click()
    }
    await expect(tabB).toContainText('*')
    expect(await page.evaluate(() => window.ketcher!.getKet())).toBe(before)
  }

  await page.keyboard.press('Control+,')
  await expect(page.getByRole('dialog', { name: '样式设计', exact: true })).toBeVisible()
  await page.getByTestId('close-window-button').click()
  await page.keyboard.press('Alt+s')
  const check = page.getByRole('dialog', { name: '结构检查', exact: true })
  await expect(check).toBeVisible()
  await check.getByRole('button', { name: '关闭', exact: true }).last().click()

  await openSettingsThroughAppMenu(page)
  await expect(page.getByRole('dialog', { name: '样式设计', exact: true })).toBeVisible()
  await page.getByTestId('close-window-button').click()
  if (app) {
    await nativeMenuAction(app, 'settings')
    await expect(page.getByRole('dialog', { name: '样式设计', exact: true })).toBeVisible()
    await page.getByTestId('close-window-button').click()
  }
  await expect(tabA).not.toContainText('*')
  expect(await page.evaluate(() => window.ketcher!.getKet())).toBe(before)
  console.log(`文件键位 ${JSON.stringify({ shell: app ? 'electron' : 'web', dialogs: app ? await dialogCounts(app) : 'DOM 对话框逐次核对' })}`)
})

test('关闭当前脏图稿的取消保留标签和草稿，确认后只移除当前图稿', async () => {
  const { app, page } = await launchApp()
  const { tabA, tabB } = await prepareTwoDocuments(page, app)
  const before = await page.evaluate(() => window.ketcher!.getKet())
  await expect.poll(() => draftCount(page), { timeout: 20_000 }).toBe(1)
  await closeCurrentDocument(page, app)
  const unsaved = page.getByRole('dialog', { name: '保存更改' })
  await expect(unsaved).toBeVisible()
  await unsaved.getByTestId('unsaved-cancel').click()
  await expect(page.getByRole('tab')).toHaveCount(2)
  await expect(tabB).toHaveAttribute('aria-selected', 'true')
  expect(await page.evaluate(() => window.ketcher!.getKet())).toBe(before)
  expect(await draftCount(page)).toBe(1)
  await closeCurrentDocument(page, app)
  await unsaved.getByTestId('unsaved-discard').click()
  await expect(page.getByRole('tab')).toHaveCount(1)
  await expect(tabA).toHaveAttribute('aria-selected', 'true')
  await expect.poll(() => draftCount(page)).toBe(0)
})

test('保存写入失败保留当前图稿、星号、后台标签和草稿', async () => {
  const { app, page } = await launchApp()
  const { tabA, tabB } = await prepareTwoDocuments(page, app)
  const before = await page.evaluate(() => window.ketcher!.getKet())
  await expect.poll(() => draftCount(page), { timeout: 20_000 }).toBe(1)
  const target = test.info().outputPath('failed.mold')
  if (app) {
    await mockSaveDialog(app, target, 'mold')
    await app.evaluate(({ ipcMain }) => {
      for (const channel of ['fs:write', 'fs:write-binary']) {
        ipcMain.removeHandler(channel)
        ipcMain.handle(channel, () => { throw new Error('模拟写入失败') })
      }
    })
  }
  await page.keyboard.press('Control+s')
  if (app) {
    await expect(page.getByTestId('toast')).toContainText('模拟写入失败')
  } else {
    const save = page.getByRole('dialog', { name: '保存文件' })
    await expect(save).toBeVisible()
    await save.locator('input[name="filename"]').fill('failed.mold')
    await page.evaluate(() => {
      URL.createObjectURL = () => { throw new Error('模拟写入失败') }
    })
    await save.getByRole('button', { name: '下载', exact: true }).click()
    await expect(page.getByTestId('toast')).toContainText('模拟写入失败')
  }
  await expect(page.getByRole('tab')).toHaveCount(2)
  await expect(tabB).toContainText('*')
  await expect(tabA).not.toContainText('*')
  expect(await page.evaluate(() => window.ketcher!.getKet())).toBe(before)
  expect(await draftCount(page)).toBe(1)
})

test('Ctrl+M 只最小化，F11 每次只切换一次全屏且不改图', async () => {
  const { app, page } = await launchApp()
  await prepareTwoDocuments(page, app)
  const before = await page.evaluate(() => window.ketcher!.getKet())
  if (!app) {
    const prevented = await page.evaluate(() => {
      const event = new KeyboardEvent('keydown', { key: 'F11', code: 'F11', bubbles: true, cancelable: true })
      document.querySelector('.document-tab.active')?.dispatchEvent(event)
      return event.defaultPrevented
    })
    expect(prevented, 'Web F11 交给浏览器').toBe(false)
    expect(await page.evaluate(() => Boolean(document.fullscreenElement))).toBe(false)
    expect(await page.evaluate(() => window.ketcher!.getKet())).toBe(before)
    return
  }

  await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0]
    const target = globalThis as typeof globalThis & { __windowShortcutCounts?: { minimize: number; fullscreen: number } }
    const counts = { minimize: 0, fullscreen: 0 }
    target.__windowShortcutCounts = counts
    const minimize = window.minimize.bind(window)
    window.minimize = () => { counts.minimize += 1; minimize() }
    const setFullScreen = window.setFullScreen.bind(window)
    window.setFullScreen = (value: boolean) => { counts.fullscreen += 1; setFullScreen(value) }
  })
  await page.keyboard.press('Control+m')
  await expect.poll(() => app.evaluate(() => (globalThis as typeof globalThis & { __windowShortcutCounts?: { minimize: number } }).__windowShortcutCounts?.minimize)).toBe(1)
  expect(await page.evaluate(() => window.ketcher!.getKet())).toBe(before)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].restore())
  await page.keyboard.press('F11')
  await expect.poll(() => app.evaluate(() => (globalThis as typeof globalThis & { __windowShortcutCounts?: { fullscreen: number } }).__windowShortcutCounts?.fullscreen)).toBe(1)
  await page.keyboard.press('F11')
  await expect.poll(() => app.evaluate(() => (globalThis as typeof globalThis & { __windowShortcutCounts?: { fullscreen: number } }).__windowShortcutCounts?.fullscreen)).toBe(2)
  expect(await page.evaluate(() => window.ketcher!.getKet())).toBe(before)

  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: '视图' }).click()
  await page.locator('.menu-command-list').getByRole('button', { name: /^全屏/ }).click()
  await expect.poll(() => app.evaluate(() => (globalThis as typeof globalThis & { __windowShortcutCounts?: { fullscreen: number } }).__windowShortcutCounts?.fullscreen)).toBe(3)
  await nativeMenuAction(app, 'fullscreen')
  await expect.poll(() => app.evaluate(() => (globalThis as typeof globalThis & { __windowShortcutCounts?: { fullscreen: number } }).__windowShortcutCounts?.fullscreen)).toBe(4)
  expect(await page.evaluate(() => window.ketcher!.getKet())).toBe(before)
})

test('快捷键一览列出两个重做键，原生粘贴显示 Ctrl+V', async () => {
  const { app, page } = await launchApp()
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: '帮助' }).click()
  await page.locator('.menu-command-list').getByRole('button', { name: '快捷键一览' }).click()
  const dialog = page.getByRole('dialog', { name: '快捷键一览' })
  await expect(dialog).toBeVisible()
  const redo = dialog.getByRole('row').filter({ hasText: '重做' }).first()
  await expect(redo).toContainText('Ctrl+Y')
  await expect(redo).toContainText('Ctrl+Shift+Z')
  await expect(dialog.getByRole('row').filter({ hasText: '粘贴' }).first()).toContainText('Ctrl+V')
  if (app) {
    expect(await app.evaluate(({ Menu }) => {
      const item = Menu.getApplicationMenu()?.getMenuItemById('office-paste')
      return { accelerator: item?.accelerator, registerAccelerator: item?.registerAccelerator }
    })).toEqual({ accelerator: 'CmdOrCtrl+V', registerAccelerator: false })
  }
  await dialog.getByRole('button', { name: '关闭', exact: true }).last().click()
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+y')
  await page.keyboard.press('Control+Shift+z')
})
