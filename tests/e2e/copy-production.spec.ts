import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { expect, test, type ElectronApplication } from '@playwright/test'
import { closeApps, launchApp } from './helpers'

const oleServer = path.resolve('resources/ole/x64/MolDesign.Ole.exe')
const officeInspector = path.resolve('resources/office/MolDesign.Office.exe')

function clipboardFormats(): string[] {
  const output = execFileSync(officeInspector, ['inspect-clipboard'], { encoding: 'utf8', timeout: 30_000 })
  return JSON.parse(output) as string[]
}

async function clickMenu(app: ElectronApplication, actionId: string) {
  await app.evaluate(({ Menu, BrowserWindow }, id) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById(id)
    const window = BrowserWindow.getAllWindows()[0]
    if (!item || !window) throw new Error(`菜单项或窗口不存在：${id}`)
    item.click(item, window, {})
  }, actionId)
}

test.beforeAll(() => {
  if (process.env.MOLDESIGN_TEST_USE_REGISTERED_OLE !== '1') execFileSync(oleServer, ['/RegServer'])
})

test.afterAll(() => {
  if (process.env.MOLDESIGN_TEST_USE_REGISTERED_OLE !== '1') execFileSync(oleServer, ['/UnregServer'])
})

test.afterEach(closeApps)

test('生产构建复制可编辑对象并写入实际 OLE/EMF 载荷', async () => {
  const { app, page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await page.evaluate(() => window.ketcher!.editor.selection('all'))
  await clickMenu(app!, 'office-copy')

  await expect(page.getByRole('alert')).toContainText('已复制可编辑对象')
  await expect(page.getByRole('alert')).toHaveCount(1)
  await expect.poll(clipboardFormats, { timeout: 30_000 }).toEqual(expect.arrayContaining([
    'Embed Source', 'KET', 'MOL', 'SMILES', 'SDF', 'CF_ENHMETAFILE',
  ]))
})
