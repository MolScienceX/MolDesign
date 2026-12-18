import { expect, test, type ElectronApplication } from '@playwright/test'
import { closeApps, launchApp } from './helpers'

test.afterEach(closeApps)

async function clickMenu(app: ElectronApplication, actionId: string) {
  await app.evaluate(({ Menu, BrowserWindow }, id) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById(id)
    const window = BrowserWindow.getAllWindows()[0]
    if (!item || !window) throw new Error(`菜单项或窗口不存在：${id}`)
    item.click(item, window, {})
  }, actionId)
}

test('OLE 与静态复制均失败时提示错误且图稿和历史不变', async () => {
  const { app, page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  const before = await page.evaluate(async () => {
    const editor = window.ketcher!.editor as unknown as { historyStack: unknown[] }
    return { ket: await window.ketcher!.getKet(), history: editor.historyStack.length }
  })
  await app!.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('office:copy')
    ipcMain.handle('office:copy', async () => {
      throw new Error('OLE 与静态复制均失败')
    })
  })

  await clickMenu(app!, 'office-copy')
  await expect(page.getByRole('alert')).toContainText('复制失败')
  await expect(page.getByRole('alert')).toHaveCount(1)
  const after = await page.evaluate(async () => {
    const editor = window.ketcher!.editor as unknown as { historyStack: unknown[] }
    return { ket: await window.ketcher!.getKet(), history: editor.historyStack.length }
  })
  expect(after).toEqual(before)
})
