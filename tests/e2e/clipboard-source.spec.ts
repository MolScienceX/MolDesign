import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { closeApps, expectStructure, launchApp } from './helpers'

test.afterEach(closeApps)

async function launchDesktop() {
  const { app, page } = await launchApp()
  if (!app) throw new Error('需要 Electron 桌面')
  return { app, page }
}

async function copyEthanol(page: Page, app: ElectronApplication) {
  await app.evaluate(({ clipboard }) => clipboard.clear())
  await page.evaluate(() => window.ketcher!.editor.selection('all'))
  await page.keyboard.press('Control+C')
  await expect(page.getByRole('alert')).toContainText(/已复制可编辑对象|已复制为静态矢量图/)
  await expect.poll(() => page.evaluate(() => window.desktopApi.readKetClipboard().catch(() => ''))).toContain('mol0')
}

async function pasteAtEmptyPoint(page: Page) {
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  await canvas.click({ position: { x: 670, y: 420 } })
  await page.keyboard.press('Control+V')
}

test('外部改写剪贴板后 Ctrl+V 粘贴外部 SMILES', async () => {
  const { app, page } = await launchDesktop()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await copyEthanol(page, app)

  await app.evaluate(async ({ clipboard }) => {
    clipboard.clear()
    await clipboard.writeText('c1ccccc1')
  })
  await expect.poll(() => page.evaluate(() => window.desktopApi.readTextClipboard())).toBe('c1ccccc1')
  await pasteAtEmptyPoint(page)
  await expectStructure(page, 9, 8)
})

test('Office 已写板但指纹尚未读取时，粘贴外部改写的内容', async () => {
  const { app, page } = await launchDesktop()
  await app.evaluate(({ clipboard }) => {
    const state = globalThis as typeof globalThis & { releaseFingerprintRead?: () => void }
    const originalRead = clipboard.read
    clipboard.clear()
    clipboard.read = async () => {
      clipboard.read = originalRead
      await new Promise<void>((resolve) => { state.releaseFingerprintRead = resolve })
      return originalRead.call(clipboard)
    }
  })
  await page.evaluate(async () => {
    await window.ketcher!.setMolecule('CCO')
    window.ketcher!.editor.selection('all')
  })
  await page.keyboard.press('Control+C')
  await expect.poll(() => app.evaluate(() => {
    return typeof (globalThis as typeof globalThis & { releaseFingerprintRead?: () => void }).releaseFingerprintRead
  })).toBe('function')
  await expect.poll(() => page.evaluate(() => window.desktopApi.readKetClipboard())).toContain('mol0')

  await app.evaluate(async ({ clipboard }) => {
    clipboard.clear()
    await clipboard.writeText('c1ccccc1')
    const state = globalThis as typeof globalThis & { releaseFingerprintRead?: () => void }
    if (!state.releaseFingerprintRead) throw new Error('指纹读取尚未挂起')
    state.releaseFingerprintRead()
  })
  await expect(page.getByRole('alert')).toContainText(/已复制可编辑对象|已复制为静态矢量图/)
  await pasteAtEmptyPoint(page)
  await expectStructure(page, 9, 8)
})

test('剪贴板未被改写时 Ctrl+V 粘贴应用内片段并保留氧原子颜色', async () => {
  const { app, page } = await launchDesktop()
  await page.evaluate(async () => {
    await window.ketcher!.setMolecule('CCO')
    window.ketcher!.editor.selection({ atoms: [2] })
  })
  await page.getByRole('button', { name: '颜色', exact: true }).click()
  await page.getByRole('textbox', { name: '颜色十六进制' }).fill('#FF0000')
  await page.getByRole('button', { name: '应用颜色', exact: true }).click()
  await expect(page.locator('[data-ketcher-editor]:visible [data-atom-id="2"]')).toHaveCSS('fill', 'rgb(255, 0, 0)')

  await copyEthanol(page, app)
  await pasteAtEmptyPoint(page)
  await expectStructure(page, 6, 4)
  const oxygenIds = await page.evaluate(() => {
    const atoms = window.ketcher!.editor.struct().atoms
    return [...atoms.keys()].filter((id) => atoms.get(id)?.label === 'O')
  })
  expect(oxygenIds).toHaveLength(2)
  for (const id of oxygenIds) {
    await expect(page.locator(`[data-ketcher-editor]:visible [data-atom-id="${id}"]`)).toHaveCSS('fill', 'rgb(255, 0, 0)')
  }
})

test('Ctrl+V 可以直接粘贴外部 MOL V2000 文本', async () => {
  const { app, page } = await launchDesktop()
  const mol = await page.evaluate(async () => {
    await window.ketcher!.setMolecule('c1ccccc1')
    const content = await window.ketcher!.getMolfile('v2000')
    await window.ketcher!.setMolecule('CCO')
    return content
  })
  expect(mol).toContain('V2000')
  await app.evaluate(async ({ clipboard }, content) => {
    clipboard.clear()
    await clipboard.writeText(content)
  }, mol)
  await expect.poll(() => page.evaluate(() => window.desktopApi.readTextClipboard())).toContain('V2000')
  await pasteAtEmptyPoint(page)
  await expectStructure(page, 9, 8)
})
