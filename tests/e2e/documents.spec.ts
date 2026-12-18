import { mkdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { _electron as electron } from 'playwright'
import { strFromU8, unzipSync } from 'fflate'
import { waitForTabEditor } from './helpers'

let testDirectory: string
const runningApps: ElectronApplication[] = []

async function launchApp() {
  delete process.env.ELECTRON_RENDERER_URL
  const executablePath = process.env.MOLDESIGN_EXECUTABLE
  const env = {
    ...process.env,
    MOLDESIGN_USER_DATA_DIR: path.join(testDirectory, 'user-data'),
    MOLDESIGN_DIALOG_BACKEND: 'electron',
  }
  const app = await electron.launch(
    executablePath ? { executablePath, env } : { args: ['dist-test'], cwd: process.cwd(), env },
  )
  runningApps.push(app)
  const page = await app.firstWindow()
  await expect(page.getByTestId('editor-status')).toHaveText('分子结构编辑器已就绪', { timeout: 45_000 })
  return { app, page }
}

async function clickMenu(app: ElectronApplication, actionId: string) {
  await app.evaluate(({ Menu, BrowserWindow }, id) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById(id)
    const window = BrowserWindow.getAllWindows()[0]
    if (!item || !window) throw new Error(`菜单项或窗口不存在：${id}`)
    item.click(item, window, {})
  }, actionId)
}

async function mockOpenDialog(app: ElectronApplication, filePath: string) {
  await app.evaluate(({ dialog }, selectedPath) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [selectedPath] })
  }, filePath)
}

async function mockSaveDialog(app: ElectronApplication, filePath: string) {
  await app.evaluate(({ dialog }, selectedPath) => {
    dialog.showSaveDialog = async () => ({
      canceled: false,
      filePath: selectedPath,
      filterIndex: 1,
    })
  }, filePath)
}

async function mockCloseChoice(app: ElectronApplication, response: number) {
  await app.evaluate(({ dialog }, choice) => {
    dialog.showMessageBox = async () => ({ response: choice, checkboxChecked: false })
  }, response)
}

async function closeWindow(app: ElectronApplication, page: Page) {
  const closed = page.waitForEvent('close')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close())
  await closed
}

test.beforeEach(async () => {
  testDirectory = test.info().outputPath('documents')
  await mkdir(testDirectory, { recursive: true })
})

test.afterEach(async () => {
  await Promise.all(runningApps.splice(0).map(async (app) => {
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false })
    }).catch(() => undefined)
    await app.close().catch(() => undefined)
  }))
})

test('saves, creates, and reopens a .mold document without undoing old content', async () => {
  const { app, page } = await launchApp()
  const documentPath = path.join(testDirectory, 'roundtrip.mold')

  await page.evaluate(() => window.ketcher!.setMolecule('C1=CC=CC=C1'))
  await expect(page).toHaveTitle(/^\*未命名 - 分子设计（MolDesign）$/)
  await mockSaveDialog(app, documentPath)
  await clickMenu(app, 'save')
  await expect(page).toHaveTitle('roundtrip.mold - 分子设计（MolDesign）')
  const savedBytes = await readFile(documentPath)
  const savedFiles = unzipSync(savedBytes)
  expect(JSON.parse(strFromU8(savedFiles['content.ket']))).toHaveProperty('root')
  expect(Object.keys(savedFiles)).toEqual([
    'mimetype',
    'manifest.json',
    'README.txt',
    'content.ket',
    'structure.mol',
    'previews/preview.svg',
  ])
  expect(savedBytes.readUInt16LE(8)).toBe(0)
  expect(strFromU8(savedBytes.subarray(30, 38))).toBe('mimetype')
  expect(savedBytes.subarray(-16).toString('utf8')).toBe('moldesign-mold/2')
  const manifest = JSON.parse(strFromU8(savedFiles['manifest.json']))
  expect(manifest).toMatchObject({
    format: 'moldesign-mold',
    formatVersion: 2,
    authoritative: 'content.ket',
    generator: { app: 'MolDesign', ketcher: '3.21.0' },
    payload: { file: 'structure.mol', format: 'mol-v3000', lossy: true },
  })
  expect(strFromU8(savedFiles['structure.mol'])).toContain('V3000')
  expect(strFromU8(savedFiles['previews/preview.svg'])).toContain('<svg')

  await clickMenu(app, 'new')
  await expect(page.getByRole('tab')).toHaveCount(2)
  await waitForTabEditor(page, page.getByRole('tab', { selected: true }))
  await expect(page).toHaveTitle('未命名 - 分子设计（MolDesign）')
  expect(await page.evaluate(() => window.ketcher!.editor.struct().isBlank())).toBe(true)
  await page.keyboard.press('Control+z')
  expect(await page.evaluate(() => window.ketcher!.editor.struct().isBlank())).toBe(true)

  await mockOpenDialog(app, documentPath)
  await clickMenu(app, 'open')
  await waitForTabEditor(page, page.getByRole('tab').first())
  await expect(page).toHaveTitle('roundtrip.mold - 分子设计（MolDesign）')
  expect(await page.evaluate(() => ({
    atoms: window.ketcher!.editor.struct().atoms.size,
    bonds: window.ketcher!.editor.struct().bonds.size,
  }))).toEqual({ atoms: 6, bonds: 6 })

  await page.evaluate(() => window.ketcher!.setMolecule('CC'))
  expect(await page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(2)
  await clickMenu(app, 'new')
  await expect(page.getByTestId('unsaved-cancel')).toHaveCount(0)
  await expect(page.getByRole('tab')).toHaveCount(3)
  await waitForTabEditor(page, page.getByRole('tab', { selected: true }))
  expect(await page.evaluate(() => window.ketcher!.editor.struct().isBlank())).toBe(true)
  console.info(`S01.12 连续新建后 ${JSON.stringify(await page.evaluate(() => ({
    editors: document.querySelectorAll('[data-ketcher-editor]').length,
    ketcherId: window.ketcher!.editor.ketcherId,
    id: window.ketcher!.id,
  })))}`)
  await page.getByRole('tab').first().locator('.document-tab-name').click()
  await waitForTabEditor(page, page.getByRole('tab').first())
  console.info(`S01.12 切回原标签 ${JSON.stringify(await page.evaluate(() => ({
    active: document.querySelector<HTMLElement>('.editor-tab-content.active')?.dataset.tabId,
    ketcherId: window.ketcher!.editor.ketcherId,
    id: window.ketcher!.id,
    atoms: window.ketcher!.editor.struct().atoms.size,
  })))}`)
  expect(await page.evaluate(() => window.ketcher!.getSmiles())).toBe('CC')
  await clickMenu(app, 'new')
  await expect(page.getByTestId('unsaved-discard')).toHaveCount(0)
  await expect(page.getByRole('tab')).toHaveCount(4)
  await waitForTabEditor(page, page.getByRole('tab', { selected: true }))
  expect(await page.evaluate(() => window.ketcher!.editor.struct().isBlank())).toBe(true)
})

test('does not mark a saved document dirty when only zooming', async () => {
  const { app, page } = await launchApp()
  const documentPath = path.join(testDirectory, 'zoom.mold')
  await page.evaluate(() => window.ketcher!.setMolecule('C'))
  await mockSaveDialog(app, documentPath)
  await clickMenu(app, 'save')
  await expect(page).toHaveTitle('zoom.mold - 分子设计（MolDesign）')

  await page.locator('.bottom-view-bar').getByTestId('mold-zoom-in').click()
  await expect(page).toHaveTitle('zoom.mold - 分子设计（MolDesign）')
  await expect(page.getByTestId('document-state')).toHaveText('文档已保存')
})

test('closing with Save writes the document before the window closes', async () => {
  const { app, page } = await launchApp()
  const documentPath = path.join(testDirectory, 'close-save.mold')
  await page.evaluate(() => window.ketcher!.setMolecule('CC'))
  await mockSaveDialog(app, documentPath)
  await mockCloseChoice(app, 0)
  await closeWindow(app, page)
  expect((await stat(documentPath)).isFile()).toBe(true)
  const savedBytes = await readFile(documentPath)
  expect(JSON.parse(strFromU8(unzipSync(savedBytes)['content.ket']))).toHaveProperty('root')
})

test('closing with Discard closes without creating a file', async () => {
  const { app, page } = await launchApp()
  const documentPath = path.join(testDirectory, 'close-discard.mold')
  await page.evaluate(() => window.ketcher!.setMolecule('CC'))
  await mockSaveDialog(app, documentPath)
  await mockCloseChoice(app, 1)
  await closeWindow(app, page)
  await expect(stat(documentPath)).rejects.toMatchObject({ code: 'ENOENT' })
})

test('closing with Cancel keeps the dirty window open', async () => {
  const { app, page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CC'))
  await mockCloseChoice(app, 2)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close())
  await page.waitForTimeout(400)
  expect(page.isClosed()).toBe(false)
  await expect(page).toHaveTitle(/^\*未命名 - 分子设计（MolDesign）$/)
  await mockCloseChoice(app, 1)
  await closeWindow(app, page)
})


test('saves every dirty tab before closing the window', async () => {
  const { app, page } = await launchApp()
  const firstPath = path.join(testDirectory, 'first-tab.mold')
  const secondPath = path.join(testDirectory, 'second-tab.mold')
  await page.evaluate(() => window.ketcher!.setMolecule('CC'))
  await page.getByTestId('new-document-tab').click()
  await expect(page.locator('.document-tab')).toHaveCount(2)
  await expect(page.getByTestId('editor-status')).toHaveText('分子结构编辑器已就绪')
  await page.evaluate(() => window.ketcher!.setMolecule('N'))

  await app.evaluate(({ dialog }, paths) => {
    let index = 0
    dialog.showSaveDialog = async () => ({
      canceled: false,
      filePath: paths[Math.min(index++, paths.length - 1)],
      filterIndex: 1,
    })
  }, [firstPath, secondPath])
  await mockCloseChoice(app, 0)
  await closeWindow(app, page)

  const first = JSON.parse(strFromU8(unzipSync(await readFile(firstPath))['content.ket']))
  const second = JSON.parse(strFromU8(unzipSync(await readFile(secondPath))['content.ket']))
  expect(first.mol0.atoms).toHaveLength(2)
  expect(second.mol0.atoms[0].label).toBe('N')
})

test('records a 1000+ atom MOLD save/open performance baseline', async () => {
  test.setTimeout(180_000)
  const { app, page } = await launchApp()
  const documentPath = path.join(testDirectory, 'large-structure.mold')
  const atomCount = 1001
  await page.evaluate((smiles) => window.ketcher!.setMolecule(smiles), 'C'.repeat(atomCount))
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size), { timeout: 30_000 }).toBe(atomCount)

  await mockSaveDialog(app, documentPath)
  const saveStarted = Date.now()
  await clickMenu(app, 'save')
  await expect(page).toHaveTitle('large-structure.mold - 分子设计（MolDesign）', { timeout: 120_000 })
  const saveMilliseconds = Date.now() - saveStarted
  await clickMenu(app, 'new')
  await expect(page).toHaveTitle('未命名 - 分子设计（MolDesign）')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(0)

  await mockOpenDialog(app, documentPath)
  const openStarted = Date.now()
  await clickMenu(app, 'open')
  await expect(page).toHaveTitle('large-structure.mold - 分子设计（MolDesign）', { timeout: 120_000 })
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size), { timeout: 60_000 }).toBe(atomCount)
  const openMilliseconds = Date.now() - openStarted
  const baseline = { atomCount, saveMilliseconds, openMilliseconds }
  console.info(`MOLD performance baseline: ${JSON.stringify(baseline)}`)
  await test.info().attach('mold-performance-baseline.json', {
    body: JSON.stringify(baseline, null, 2),
    contentType: 'application/json',
  })
})
