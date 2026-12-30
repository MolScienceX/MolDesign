import { readFile, writeFile } from 'node:fs/promises'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { closeApps, expectStructure, isBrowser, launchApp, mockSaveDialog, saveThroughToolbar, waitForTabEditor } from './helpers'

interface ClipboardState {
  reads: number
  writes: number
  text: string
}

type ClipboardWindow = Window & {
  __keyboardFocusClipboard?: ClipboardState
  __keyboardFocusTextClipboard?: ClipboardState
}
type ClipboardGlobal = typeof globalThis & { __keyboardFocusClipboard?: ClipboardState }

async function installClipboardMock(page: Page, app?: ElectronApplication): Promise<void> {
  if (app) {
    await app.evaluate(({ ipcMain }) => {
      const state: ClipboardState = { reads: 0, writes: 0, text: '' }
      ;(globalThis as ClipboardGlobal).__keyboardFocusClipboard = state
      for (const channel of ['office:copy', 'clipboard:read-ket', 'clipboard:read-text', 'clipboard:write-text', 'clipboard:fingerprint']) {
        ipcMain.removeHandler(channel)
      }
      ipcMain.handle('office:copy', () => {
        state.writes += 1
        return 'static'
      })
      ipcMain.handle('clipboard:read-ket', () => {
        state.reads += 1
        return state.text
      })
      ipcMain.handle('clipboard:read-text', () => {
        state.reads += 1
        return state.text
      })
      ipcMain.handle('clipboard:write-text', (_event, text: string) => {
        state.writes += 1
        state.text = text
      })
      ipcMain.handle('clipboard:fingerprint', () => 'keyboard-focus-mock')
    })
    return
  }
  await page.evaluate(() => {
    const state: ClipboardState = { reads: 0, writes: 0, text: '' }
    ;(window as ClipboardWindow).__keyboardFocusClipboard = state
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        readText: async () => {
          state.reads += 1
          return state.text
        },
        writeText: async (text: string) => {
          state.writes += 1
          state.text = text
        },
      },
    })
  })
}

async function clipboardCalls(page: Page, app?: ElectronApplication): Promise<ClipboardState> {
  if (app) {
    return app.evaluate(() => {
      const state = (globalThis as ClipboardGlobal).__keyboardFocusClipboard
      if (!state) throw new Error('剪贴板模拟尚未安装')
      return { ...state }
    })
  }
  return page.evaluate(() => {
    const state = (window as ClipboardWindow).__keyboardFocusClipboard
    if (!state) throw new Error('剪贴板模拟尚未安装')
    return { ...state }
  })
}

async function canvasState(page: Page) {
  return page.evaluate(async () => ({
    ket: await window.ketcher!.getKet(),
    selection: window.ketcher!.editor.selection(),
    zoom: window.ketcher!.editor.zoom(),
    tabs: [...document.querySelectorAll('.document-tab-name')].map((tab) => tab.textContent),
  }))
}

async function settle(page: Page): Promise<void> {
  await page.evaluate(() => new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  }))
}

async function openShortcuts(page: Page) {
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: '帮助' }).click()
  await page.locator('.menu-command-list').getByRole('button', { name: '快捷键一览' }).click()
  const dialog = page.getByRole('dialog', { name: '快捷键一览' })
  await expect(dialog).toBeVisible()
  await dialog.getByTestId('close-window-button').focus()
  return dialog
}

async function prepareSavedAAndDirtyB(page: Page, app?: ElectronApplication) {
  if (app) await mockSaveDialog(app, test.info().outputPath('a.mold'), 'mold')
  const downloading = app ? undefined : page.waitForEvent('download')
  await saveThroughToolbar(page)
  if (downloading) {
    const saveDialog = page.getByRole('dialog', { name: '保存文件' })
    await saveDialog.locator('input[name="filename"]').fill('a.mold')
    await saveDialog.getByRole('button', { name: '下载', exact: true }).click()
    await (await downloading).saveAs(test.info().outputPath('a.mold'))
  }
  const tabA = page.getByRole('tab').first()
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
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await canvas.click({ position: { x: 600, y: 400 } })
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.selection()?.atoms?.length ?? 0)).toBe(1)
  await expect(tabB).toContainText('*')
  return { tabA, tabB }
}

async function installTextClipboardMock(page: Page): Promise<void> {
  await page.evaluate(() => {
    const state: ClipboardState = { reads: 0, writes: 0, text: '' }
    ;(window as ClipboardWindow).__keyboardFocusTextClipboard = state
    const textTarget = (target: EventTarget | null): HTMLInputElement | HTMLTextAreaElement | null => {
      if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) return null
      return target.hasAttribute('data-cliparea') ? null : target
    }
    const copyOrCut = (event: ClipboardEvent) => {
      const target = textTarget(event.target)
      if (!target) return
      event.preventDefault()
      const start = target.selectionStart ?? 0
      const end = target.selectionEnd ?? start
      state.writes += 1
      state.text = target.value.slice(start, end)
      if (event.type === 'cut') document.execCommand('insertText', false, '')
    }
    document.addEventListener('copy', copyOrCut, true)
    document.addEventListener('cut', copyOrCut, true)
    document.addEventListener('keydown', (event) => {
      const target = textTarget(event.target)
      if (!target || !(event.ctrlKey || event.metaKey) || event.code !== 'KeyV') return
      event.preventDefault()
      state.reads += 1
      document.execCommand('insertText', false, state.text)
    })
  })
}

test.afterEach(closeApps)

test('快捷键一览中的页面快捷键不修改后台图稿，关闭后撤销恢复', async () => {
  const { app, page } = await launchApp()
  await installClipboardMock(page, app)
  const { tabA, tabB } = await prepareSavedAAndDirtyB(page, app)
  const dialog = await openShortcuts(page)
  const before = await canvasState(page)
  const clipboardBefore = await clipboardCalls(page, app)
  console.log(`快捷键一览打开时 ${JSON.stringify({ before, clipboardBefore })}`)
  await page.screenshot({ path: test.info().outputPath('shortcuts-before.png'), fullPage: true })

  for (const key of ['Control+z', 'Control+y', 'Control+Shift+z', 'Control+a', 'Control+x', 'Control+c', 'Control+v', 'Control+=', 'Control+-', 'Control+0', 'Control+m']) {
    await page.keyboard.press(key)
    await settle(page)
    await expect(dialog, `${key} 不应关闭快捷键一览`).toBeVisible()
    expect(await canvasState(page), `${key} 不应修改后台图稿、选区、缩放或标签`).toEqual(before)
    expect(await clipboardCalls(page, app), `${key} 不应读写系统剪贴板`).toEqual(clipboardBefore)
  }
  await expect(page.getByText('创建单体', { exact: true })).toHaveCount(0)
  await dialog.getByTestId('close-window-button').evaluate((button) => {
    button.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    for (const [key, code] of [['z', 'KeyZ'], ['Enter', 'Enter'], ['Escape', 'Escape']]) {
      button.dispatchEvent(new KeyboardEvent('keydown', { key, code, ctrlKey: code === 'KeyZ', bubbles: true, cancelable: true, isComposing: true }))
    }
  })
  await expect(dialog, '组字候选确认和取消不应关闭对话框').toBeVisible()
  expect(await canvasState(page), '组字候选键不应修改后台状态').toEqual(before)
  await dialog.getByTestId('close-window-button').evaluate((button) => {
    button.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
  })
  await page.keyboard.press('Control+z')
  await settle(page)
  expect(await canvasState(page), '退出组字但模态仍打开时继续保护后台状态').toEqual(before)
  console.log(`页面按键与模拟组字后 ${JSON.stringify({ after: await canvasState(page), clipboard: await clipboardCalls(page, app) })}`)

  await dialog.locator('footer').getByRole('button', { name: '关闭', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await page.keyboard.press('Control+z')
  await expectStructure(page, 6, 6)
  await page.keyboard.press('Control+y')
  await expectStructure(page, 7, 6)
  await expect(tabA).not.toContainText('*')
  await expect(tabB).toContainText('*')
  await page.screenshot({ path: test.info().outputPath('shortcuts-after-history.png'), fullPage: true })
})

test('模态打开时应用与原生菜单编辑命令使用同一焦点保护', async () => {
  const { app, page } = await launchApp()
  await installClipboardMock(page, app)
  await prepareSavedAAndDirtyB(page, app)
  const dialog = await openShortcuts(page)
  const before = await canvasState(page)
  const clipboardBefore = await clipboardCalls(page, app)

  if (app) {
    for (const action of ['undo', 'redo', 'cut', 'office-copy', 'office-paste', 'select-all', 'zoom-in', 'zoom-out', 'zoom-reset']) {
      await app.evaluate(({ BrowserWindow, Menu }, id) => {
        const item = Menu.getApplicationMenu()?.getMenuItemById(id)
        const window = BrowserWindow.getAllWindows()[0]
        if (!item?.click || !window) throw new Error(`原生菜单项不可用：${id}`)
        item.click(item, window, {})
      }, action)
      await settle(page)
      expect(await canvasState(page), `Electron 菜单 ${action} 不应修改后台状态`).toEqual(before)
      expect(await clipboardCalls(page, app), `Electron 菜单 ${action} 不应读写剪贴板`).toEqual(clipboardBefore)
    }
  } else {
    for (const name of ['撤销', '重做', '全选']) {
      await page.getByRole('button', { name: '≡ 菜单' }).evaluate((button: HTMLButtonElement) => button.click())
      await page.locator('.menu-primary').getByRole('button', { name: '编辑' }).evaluate((button: HTMLButtonElement) => button.click())
      await page.locator('.menu-command-list').getByRole('button', { name: new RegExp(`^${name}`) }).evaluate((button: HTMLButtonElement) => button.click())
      await settle(page)
      expect(await canvasState(page), `应用菜单 ${name} 不应修改后台状态`).toEqual(before)
    }
  }
  await expect(dialog).toBeVisible()
  console.log(`菜单回调后 ${JSON.stringify({ shell: isBrowser() ? 'web-prod' : 'electron', after: await canvasState(page), clipboard: await clipboardCalls(page, app) })}`)
})

test('文字框编辑和组字不触碰画布，关闭后画布快捷键恢复', async () => {
  const { app, page } = await launchApp()
  await installClipboardMock(page, app)
  await installTextClipboardMock(page)
  await prepareSavedAAndDirtyB(page, app)
  const before = await canvasState(page)
  const canvasClipboardBefore = await clipboardCalls(page, app)

  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: '文件' }).click()
  await page.locator('.menu-command-list').getByRole('button', { name: /^转化/ }).click()
  const dialog = page.getByRole('dialog', { name: '转化结构' })
  const input = dialog.getByRole('textbox', { name: '结构文本' })
  await input.fill('CCO')
  await input.press('Control+a')
  expect(await input.evaluate((node: HTMLTextAreaElement) => [node.selectionStart, node.selectionEnd])).toEqual([0, 3])
  await input.press('Control+c')
  await input.press('Control+x')
  await expect(input).toHaveValue('')
  await input.press('Control+z')
  await expect(input).toHaveValue('CCO')
  await input.press('End')
  await input.press('Control+v')
  await expect(input).toHaveValue('CCOCCO')
  await expect(input).toBeFocused()
  await input.press('Control+z')
  await expect(input).toHaveValue('CCO')
  const textClipboard = await page.evaluate(() => {
    const state = (window as ClipboardWindow).__keyboardFocusTextClipboard
    if (!state) throw new Error('文字剪贴板模拟尚未安装')
    return { ...state }
  })
  expect(textClipboard).toEqual({ reads: 1, writes: 2, text: 'CCO' })
  expect(await canvasState(page)).toEqual(before)
  expect(await clipboardCalls(page, app)).toEqual(canvasClipboardBefore)

  await input.evaluate((node) => {
    node.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    for (const [key, code] of [['z', 'KeyZ'], ['Enter', 'Enter'], ['Escape', 'Escape']]) {
      node.dispatchEvent(new KeyboardEvent('keydown', { key, code, ctrlKey: code === 'KeyZ', bubbles: true, cancelable: true, isComposing: true }))
    }
  })
  await expect(dialog).toBeVisible()
  await expect(input).toHaveValue('CCO')
  expect(await canvasState(page)).toEqual(before)
  await input.evaluate((node) => node.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })))
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await page.keyboard.press('Control+z')
  await expectStructure(page, 6, 6)
  await page.keyboard.press('Control+y')
  await expectStructure(page, 7, 6)
  console.log(`文字与组字 ${JSON.stringify({ textClipboard, canvasClipboard: await clipboardCalls(page, app), after: await canvasState(page) })}`)
  await page.screenshot({ path: test.info().outputPath('text-input-after.png'), fullPage: true })
})

test('非模态反馈浮窗仍允许画布缩放并保留 Esc 行为', async () => {
  const { page } = await launchApp()
  await page.locator('.left-tool-panel').getByTestId('mold-bonds').click()
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const bounds = await canvas.boundingBox()
  if (!bounds) throw new Error('画布不可见')
  await page.mouse.move(bounds.x + 300, bounds.y + 250)
  await page.mouse.down()
  await page.mouse.move(bounds.x + 380, bounds.y + 250, { steps: 6 })
  await page.mouse.up()
  await expectStructure(page, 2, 1)
  const ket = await page.evaluate(() => window.ketcher!.getKet())

  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: '帮助' }).click()
  await page.locator('.menu-command-list').getByRole('button', { name: '反馈', exact: true }).click()
  const feedback = page.getByTestId('feedback-popover')
  await expect(feedback).toBeVisible()
  await expect(feedback).toHaveAttribute('aria-modal', 'false')
  await expect(feedback.getByRole('button', { name: '关闭' })).toBeFocused()
  await page.keyboard.press('Control+=')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.zoom())).toBeCloseTo(1.6)
  expect(await page.evaluate(() => window.ketcher!.getKet())).toBe(ket)
  await page.keyboard.press('Escape')
  await expect(feedback).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle')).toHaveClass(/tool-active/)
})

async function editingState(page: Page) {
  return page.evaluate(async () => ({
    ket: await window.ketcher!.getKet(),
    history: window.ketcher!.editor.historyPtr,
    selection: window.ketcher!.editor.selection(),
    tab: document.querySelector('.document-tab.active .document-tab-name')?.textContent,
  }))
}

async function dispatchCompositionKey(page: Page, testId: string, key: 'Enter' | 'Escape', use229: boolean) {
  return page.getByTestId(testId).evaluate((node, { key, use229 }) => {
    node.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    const event = new KeyboardEvent('keydown', {
      key,
      code: key,
      bubbles: true,
      cancelable: true,
      isComposing: !use229,
    })
    if (use229) Object.defineProperty(event, 'keyCode', { value: 229 })
    node.dispatchEvent(event)
    node.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
    return { defaultPrevented: event.defaultPrevented }
  }, { key, use229 })
}

async function openAtomLabelEditor(page: Page) {
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  await page.locator('.left-tool-panel').getByTestId('mold-template-0').click()
  await canvas.click({ position: { x: 350, y: 250 } })
  await expectStructure(page, 6, 6)
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  const point = await page.evaluate(() => {
    const struct = window.ketcher!.editor.struct()
    const atom = [...struct.atoms.values()][0]
    const render = window.ketcher!.editor.render
    const rect = render.clientArea.getBoundingClientRect()
    const canvas = { x: atom.pp.x * render.options.microModeScale, y: atom.pp.y * render.options.microModeScale }
    return {
      x: rect.left + (canvas.x - render.viewBox.minX) * render.options.zoom,
      y: rect.top + (canvas.y - render.viewBox.minY) * render.options.zoom,
    }
  })
  await page.mouse.dblclick(point.x, point.y)
  const input = page.getByTestId('atom-label-input')
  await expect(input).toBeVisible()
  await input.fill('N')
  return input
}

test('模态关闭按钮支持 Tab、Space 和 Enter 且每次只激活一次', async () => {
  const { app, page } = await launchApp()
  await prepareSavedAAndDirtyB(page, app)
  let dialog = await openShortcuts(page)
  const before = await canvasState(page)
  const headerClose = dialog.getByTestId('close-window-button')
  const footerClose = dialog.locator('footer').getByRole('button', { name: '关闭', exact: true })
  await headerClose.focus()
  await page.keyboard.press('Tab')
  await expect(footerClose).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(headerClose).toBeFocused()

  for (const key of ['Space', 'Enter']) {
    await headerClose.evaluate((button) => {
      const target = window as Window & { __modalCloseCount?: number }
      target.__modalCloseCount = 0
      button.addEventListener('click', () => { target.__modalCloseCount = (target.__modalCloseCount ?? 0) + 1 }, { once: true })
    })
    await page.keyboard.press(key)
    await expect(dialog, `${key} 应激活关闭按钮`).toHaveCount(0)
    expect(await page.evaluate(() => (window as Window & { __modalCloseCount?: number }).__modalCloseCount)).toBe(1)
    expect(await canvasState(page)).toEqual(before)
    dialog = await openShortcuts(page)
  }
  console.log(`模态按钮键盘操作 ${JSON.stringify(await canvasState(page))}`)
})

test('真实模态下拉框方向键改变选项且不修改后台图稿', async () => {
  const { app, page } = await launchApp()
  await prepareSavedAAndDirtyB(page, app)
  const before = await canvasState(page)
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: /^工具/ }).click()
  await page.locator('.menu-command-list').getByRole('button', { name: /^设置/ }).click()
  const dialog = page.getByRole('dialog', { name: '样式设计', exact: true })
  const select = page.getByRole('dialog', { name: '样式设计' }).getByRole('combobox', { name: '键长单位' })
  await select.selectOption('px')
  await select.focus()
  await page.keyboard.press('ArrowDown')
  await expect(select).toHaveValue('pt')
  expect(await canvasState(page)).toEqual(before)
  await select.focus()
  await page.keyboard.press('ArrowUp')
  await expect(select).toHaveValue('px')
  expect(await canvasState(page)).toEqual(before)
  console.log(`模态下拉框方向键 ${JSON.stringify({ value: await select.inputValue(), state: await canvasState(page) })}`)
})

for (const [kind, testId] of [['原子标签', 'atom-label-input'], ['画布文字', 'inline-text-editor']] as const) {
  for (const candidate of [
    { key: 'Enter' as const, use229: false, title: 'isComposing 候选确认' },
    { key: 'Escape' as const, use229: true, title: '229 候选取消' },
  ]) {
    test(`${kind}${candidate.title}不提交或关闭，结束后普通按键恢复`, async () => {
      const { page } = await launchApp()
      let input
      if (kind === '原子标签') {
        input = await openAtomLabelEditor(page)
      } else {
        await page.locator('.bottom-view-bar').getByTestId('mold-text').click()
        await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').click({ position: { x: 320, y: 230 } })
        input = page.getByTestId(testId)
        await expect(input).toBeVisible()
        await input.fill('标题')
      }
      const before = await editingState(page)
      const dispatch = await dispatchCompositionKey(page, testId, candidate.key, candidate.use229)
      const during = await editingState(page)
      console.log(`${kind}${candidate.title} ${JSON.stringify({ dispatch, before, during, editors: await input.count() })}`)
      expect(dispatch.defaultPrevented, '不应吞掉输入法候选键默认处理').toBe(false)
      await expect(input, '组字候选键不应关闭编辑器').toBeVisible()
      expect(during, '组字候选键不应修改结构、历史、选区或保存标记').toEqual(before)

      await input.press(candidate.key)
      await expect(input).toHaveCount(0)
      if (candidate.key === 'Escape') {
        expect(await editingState(page)).toEqual(before)
        return
      }
      const committed = await editingState(page)
      expect(committed.history).toBe(before.history + 1)
      if (kind === '原子标签') {
        expect(await page.evaluate(() => [...window.ketcher!.editor.struct().atoms.values()].map((atom) => atom.label))).toEqual(['N', 'C', 'C', 'C', 'C', 'C'])
      } else {
        await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().texts.size)).toBe(1)
      }
      await page.keyboard.press('Control+z')
      await expect.poll(() => page.evaluate(() => window.ketcher!.editor.historyPtr)).toBe(before.history)
      if (kind === '原子标签') {
        expect(await page.evaluate(() => [...window.ketcher!.editor.struct().atoms.values()].map((atom) => atom.label))).toEqual(['C', 'C', 'C', 'C', 'C', 'C'])
      } else {
        await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().texts.size)).toBe(0)
      }
    })
  }
}

test('有损保存确认框组字 Enter 和 229 Esc 不确认或取消', async () => {
  const { app, page } = await launchApp()
  const source = test.info().outputPath('composition-source.mol')
  const mol = await page.evaluate(async () => {
    await window.ketcher!.setMolecule('CCO')
    return window.ketcher!.getMolfile('v2000')
  })
  await writeFile(source, mol, 'utf8')
  const choosing = app ? undefined : page.waitForEvent('filechooser')
  if (app) {
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
    }, source)
  }
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: '文件' }).click()
  await page.locator('.menu-command-list').getByRole('button', { name: /^打开(?:\s|$)/ }).click()
  if (choosing) await (await choosing).setFiles(source)
  await expect(page).toHaveTitle('source.mol - 分子设计（MolDesign）').catch(async () => {
    await expect(page).toHaveTitle('composition-source.mol - 分子设计（MolDesign）')
  })
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  const bounds = await canvas.boundingBox()
  await page.locator('.left-tool-panel').getByTestId('mold-bracket-square').click()
  await page.mouse.move(bounds!.x + 300, bounds!.y + 200)
  await page.mouse.down()
  await page.mouse.move(bounds!.x + 380, bounds!.y + 300, { steps: 5 })
  await page.mouse.up()
  await expect(page.locator('[data-bracket-id]')).toBeVisible()
  if (app) await saveThroughToolbar(page)
  else await page.keyboard.press('Control+s')
  const confirm = page.getByTestId('confirm-dialog')
  await expect(confirm).toBeVisible()
  const before = await readFile(source, 'utf8')
  const primary = confirm.getByTestId('confirm-choice-mold')
  await primary.focus()
  const enter = await dispatchCompositionKey(page, 'confirm-choice-mold', 'Enter', false)
  console.log(`确认框组字 Enter ${JSON.stringify({ enter, visible: await confirm.count() })}`)
  expect(enter.defaultPrevented).toBe(false)
  await expect(confirm).toBeVisible()
  const escape = await dispatchCompositionKey(page, 'confirm-choice-mold', 'Escape', true)
  expect(escape.defaultPrevented).toBe(false)
  await expect(confirm).toBeVisible()
  expect(await readFile(source, 'utf8')).toBe(before)
  await primary.press('Escape')
  await expect(confirm).toHaveCount(0)
  expect(await readFile(source, 'utf8')).toBe(before)
})
