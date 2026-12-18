import { expect, test, type Page } from '@playwright/test'
import type { ElectronApplication } from 'playwright'
import { closeApps, expectStructure, isBrowser, launchApp, waitForTabEditor } from './helpers'

interface ClipboardTestState {
  reads: number
  release: ((value: string) => void) | null
  finishWrite?: () => void
}

type ClipboardTestWindow = Window & {
  __clipboardTest: ClipboardTestState
}

function installDelayedClipboard() {
  const target = window as unknown as ClipboardTestWindow
  const state: ClipboardTestState = { reads: 0, release: null }
  target.__clipboardTest = state
  const delayedRead = () => {
    state.reads += 1
    return new Promise<string>((resolve) => {
      state.release = (value) => {
        state.release = null
        resolve(value)
      }
    })
  }
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      readText: delayedRead,
      writeText: () => new Promise<void>((resolve) => { state.finishWrite = resolve }),
    },
  })
}

async function launchWithDelayedClipboard() {
  const launched = await launchApp({
    onPageCreated: isBrowser() ? async (page) => {
      await page.addInitScript(installDelayedClipboard)
    } : undefined,
  })
  if (launched.app) {
    await launched.app.evaluate(({ ipcMain }) => {
      const main = globalThis as typeof globalThis & { __clipboardTest: ClipboardTestState }
      const state: ClipboardTestState = { reads: 0, release: null }
      main.__clipboardTest = state
      const delayedRead = () => {
        state.reads += 1
        return new Promise<string>((resolve) => {
          state.release = (value) => {
            state.release = null
            resolve(value)
          }
        })
      }
      ipcMain.removeHandler('clipboard:read-ket')
      ipcMain.removeHandler('clipboard:read-text')
      ipcMain.handle('clipboard:read-ket', delayedRead)
      ipcMain.handle('clipboard:read-text', delayedRead)
      ipcMain.removeHandler('clipboard:write-text')
      ipcMain.handle('clipboard:write-text', () => new Promise<void>((resolve) => { state.finishWrite = resolve }))
    })
  }
  return launched
}

async function waitForClipboardRead(page: Page, reads: number, app?: ElectronApplication) {
  if (app) {
    await expect.poll(() => app.evaluate(() => {
      return (globalThis as typeof globalThis & { __clipboardTest: ClipboardTestState }).__clipboardTest.reads
    })).toBe(reads)
    return
  }
  await expect.poll(() => page.evaluate(() => (window as unknown as ClipboardTestWindow).__clipboardTest.reads)).toBe(reads)
}

async function releaseClipboard(page: Page, value: string, app?: ElectronApplication) {
  if (app) {
    await app.evaluate((_, text) => {
      const state = (globalThis as typeof globalThis & { __clipboardTest: ClipboardTestState }).__clipboardTest
      if (!state.release) throw new Error('没有等待中的剪贴板读取')
      state.release(text)
    }, value)
  } else {
    await page.evaluate((text) => {
      const state = (window as unknown as ClipboardTestWindow).__clipboardTest
      if (!state.release) throw new Error('没有等待中的剪贴板读取')
      state.release(text)
    }, value)
  }
  await page.waitForTimeout(150)
}

async function pasteThroughMenuWithoutMovingFocus(page: Page) {
  await page.getByRole('button', { name: '≡ 菜单' }).evaluate((button: HTMLButtonElement) => button.click())
  await page.locator('.menu-primary').getByRole('button', { name: '编辑' }).evaluate((button: HTMLButtonElement) => button.click())
  await page.locator('.menu-command-list').getByRole('button', { name: /^粘贴/ }).evaluate((button: HTMLButtonElement) => button.click())
}

test.afterEach(closeApps)

test('等待复制时从 A 发起的粘贴不会读取剪贴板或写入 B', async () => {
  const { app, page } = await launchWithDelayedClipboard()
  const nitrogenKet = await page.evaluate(async () => {
    await window.ketcher!.setMolecule('N')
    const ket = await window.ketcher!.getKet()
    await window.ketcher!.setMolecule('C')
    return ket
  })
  await expectStructure(page, 1, 0)
  const a = page.getByRole('tab').first()
  await page.evaluate(() => window.ketcher!.editor.selection('all'))
  const originalA = await page.evaluate(() => window.ketcher!.getKet())
  await page.getByTestId('new-document-tab').click()
  const b = page.getByRole('tab').nth(1)
  await waitForTabEditor(page, b)
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  const originalB = await page.evaluate(() => window.ketcher!.getKet())
  await a.locator('.document-tab-name').click()
  await waitForTabEditor(page, a)

  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: '编辑' }).click()
  const editMenu = page.locator('.menu-command-list')
  if (app) await editMenu.getByRole('button', { name: /^复制 ▸$/ }).click()
  await editMenu.getByRole('button', { name: '复制为 SMILES' }).click()
  const writePending = () => app
    ? app.evaluate(() => Boolean((globalThis as typeof globalThis & { __clipboardTest: ClipboardTestState }).__clipboardTest.finishWrite))
    : page.evaluate(() => Boolean((window as unknown as ClipboardTestWindow).__clipboardTest.finishWrite))
  await expect.poll(writePending).toBe(true)
  if (app) {
    await page.getByRole('button', { name: '≡ 菜单' }).click()
    await page.locator('.menu-primary').getByRole('button', { name: '编辑' }).click()
    await editMenu.getByRole('button', { name: /^粘贴/ }).click()
  } else {
    await page.keyboard.press('Control+V')
  }
  await waitForClipboardRead(page, 0, app)
  await b.locator('.document-tab-name').click()
  await waitForTabEditor(page, b)
  if (app) {
    await app.evaluate(() => {
      const state = (globalThis as typeof globalThis & { __clipboardTest: ClipboardTestState }).__clipboardTest
      state.finishWrite!()
    })
  } else {
    await page.evaluate(() => (window as unknown as ClipboardTestWindow).__clipboardTest.finishWrite!())
  }

  // A fresh request from B proves the copy queue has drained. Only this request may read.
  await page.keyboard.press('Control+V')
  await waitForClipboardRead(page, 1, app)
  await releaseClipboard(page, nitrogenKet, app)
  await expectStructure(page, 4, 2)
  await page.keyboard.press('Control+Z')
  await expect.poll(() => page.evaluate(() => window.ketcher!.getKet())).toBe(originalB)
  await a.locator('.document-tab-name').click()
  await waitForTabEditor(page, a)
  await expect.poll(() => page.evaluate(() => window.ketcher!.getKet())).toBe(originalA)
  await waitForClipboardRead(page, 1, app)
})

test('异步结构粘贴不会写入 B，有效目标可独立撤销', async () => {
  const { app, page } = await launchWithDelayedClipboard()
  const nitrogenKet = await page.evaluate(async () => {
    await window.ketcher!.setMolecule('N')
    const ket = await window.ketcher!.getKet()
    await window.ketcher!.setMolecule('C')
    return ket
  })
  await expectStructure(page, 1, 0)

  await page.keyboard.press('Control+V')
  await waitForClipboardRead(page, 1, app)
  await page.getByTestId('new-document-tab').click()
  await waitForTabEditor(page, page.getByRole('tab').nth(1))
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await expectStructure(page, 3, 2)

  await releaseClipboard(page, nitrogenKet, app)
  await expectStructure(page, 3, 2)
  await page.locator('.document-tab-name').first().click()
  await waitForTabEditor(page, page.getByRole('tab').first())
  await expectStructure(page, 1, 0)

  await page.keyboard.press('Control+V')
  await waitForClipboardRead(page, 2, app)
  await releaseClipboard(page, nitrogenKet, app)
  await expectStructure(page, 2, 0)
  await page.keyboard.press('Control+Z')
  await expectStructure(page, 1, 0)

  await page.keyboard.press('Control+V')
  await waitForClipboardRead(page, 3, app)
  await releaseClipboard(page, nitrogenKet, app)
  await expectStructure(page, 2, 0)
  await page.keyboard.press('Control+Z')
  await expectStructure(page, 1, 0)

  await page.locator('.document-tab-name').nth(1).click()
  await waitForTabEditor(page, page.getByRole('tab').nth(1))
  await expectStructure(page, 3, 2)
})

test('异步文本粘贴不抢焦点，有效目标只插入一次', async () => {
  const { app, page } = await launchWithDelayedClipboard()
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: /^工具/ }).click()
  await page.locator('.menu-command-list').getByRole('button', { name: /^设置/ }).click()
  const dialog = page.getByRole('dialog', { name: '样式设计', exact: true })
  const bondLength = dialog.getByRole('spinbutton', { name: '键长', exact: true })
  const originalBondLength = await bondLength.inputValue()
  const presetName = dialog.getByRole('textbox', { name: '新预设名称' })
  await presetName.fill('A')

  await presetName.focus()
  await pasteThroughMenuWithoutMovingFocus(page)
  await waitForClipboardRead(page, 1, app)
  await bondLength.focus()
  await releaseClipboard(page, 'late', app)
  await expect(bondLength).toBeFocused()

  await expect(presetName).toHaveValue('A')
  await expect(bondLength).toHaveValue(originalBondLength)

  await presetName.focus()
  await presetName.evaluate((input: HTMLInputElement) => input.setSelectionRange(1, 1))
  await pasteThroughMenuWithoutMovingFocus(page)
  await waitForClipboardRead(page, 2, app)
  await releaseClipboard(page, 'B', app)
  await expect(presetName).toHaveValue('AB')
  await expect(presetName).toBeFocused()
  await expect(bondLength).toHaveValue(originalBondLength)
})
