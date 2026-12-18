import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import {
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test'
import { _electron as electron } from 'playwright'

const testDirectory = path.resolve('test-results', 'desktop')
const runningApps: ElectronApplication[] = []

async function launchApp(fileArg?: string, extraArgs: string[] = []) {
  delete process.env.ELECTRON_RENDERER_URL
  const executablePath = process.env.MOLDESIGN_EXECUTABLE
  const args = fileArg ? [executablePath ? '.' : 'dist-test', ...extraArgs, fileArg] : [executablePath ? '.' : 'dist-test', ...extraArgs]
  const env = {
    ...process.env,
    MOLDESIGN_USER_DATA_DIR: path.join(testDirectory, 'user-data'),
    MOLDESIGN_DIALOG_BACKEND: 'electron',
  }
  const app = await electron.launch(
    executablePath
      ? { executablePath, args, env }
      : { args, cwd: process.cwd(), env },
  )
  runningApps.push(app)
  const page = await app.firstWindow()
  await page.waitForFunction(() => Boolean(window.ketcher), undefined, {
    timeout: 45_000,
  })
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

test.beforeEach(async () => {
  await rm(testDirectory, { recursive: true, force: true })
  await mkdir(testDirectory, { recursive: true })
})

test.afterEach(async () => {
  await Promise.all(
    runningApps.splice(0).map(async (app) => {
      await app
        .evaluate(({ dialog }) => {
          dialog.showMessageBox = async () => ({
            response: 1,
            checkboxChecked: false,
          })
        })
        .catch(() => undefined)
      await app.close().catch(() => undefined)
    }),
  )
})

test.afterAll(async () => {
  await rm(testDirectory, { recursive: true, force: true })
})

test('uses the same undo, redo, and zoom behavior for menus and shortcuts', async () => {
  const { app, page } = await launchApp()

  await page.locator('.left-tool-panel').getByTestId('mold-bonds').click()
  const canvas = page
    .locator('[data-ketcher-editor]:visible')
    .getByTestId('ketcher-canvas')
  const bounds = await canvas.boundingBox()
  expect(bounds).not.toBeNull()
  const startX = bounds!.x + bounds!.width * 0.5
  const startY = bounds!.y + bounds!.height * 0.5
  await page.mouse.move(startX, startY)
  await page.mouse.down()
  await page.mouse.move(startX + 80, startY, { steps: 6 })
  await page.mouse.up()
  expect(await page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(
    2,
  )
  await expect.poll(() => page.evaluate(() => {
    const editor = window.ketcher!.editor as unknown as { historyStack: unknown[] }
    return editor.historyStack.length
  })).toBeGreaterThan(0)

  const redoAccelerator = await app.evaluate(({ Menu }) => {
    return Menu.getApplicationMenu()?.getMenuItemById('redo')?.accelerator
  })
  expect(redoAccelerator).toBe('CmdOrCtrl+Y')

  await clickMenu(app, 'undo')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().isBlank())).toBe(
    true,
  )
  await expect.poll(() => page.evaluate(() => (window.ketcher!.editor as unknown as { historyPtr: number }).historyPtr)).toBe(0)
  await clickMenu(app, 'redo')
  await page.waitForFunction(() => window.ketcher!.editor.struct().atoms.size === 2)
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await canvas.click({ position: { x: 40, y: 40 } })
  await page.keyboard.press('Control+z')
  await page.waitForFunction(() => window.ketcher!.editor.struct().isBlank())
  expect(await page.evaluate(() => (window.ketcher!.editor as unknown as { historyPtr: number }).historyPtr)).toBe(0)
  await page.waitForTimeout(200)
  await page.keyboard.press('Control+y')
  await page.waitForFunction(() => window.ketcher!.editor.struct().atoms.size === 2)

  await clickMenu(app, 'zoom-in')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.zoom())).toBeCloseTo(1.6)
  await page.keyboard.press('Control+-')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.zoom())).toBeCloseTo(1.5)
  await clickMenu(app, 'zoom-in')
  await expect(page.locator('.bottom-view-bar .zoom-value')).toHaveText('107%')
  await page.keyboard.press('Control+0')
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.zoom())).toBeCloseTo(1.5)

  await clickMenu(app, 'about')
  await expect(page.getByRole('dialog')).toContainText('Apache License 2.0')
  await page.getByRole('dialog').getByRole('button', { name: '关闭', exact: true }).click()
})

test('persists recent files, opens them from the menu, and clears them', async () => {
  const first = await launchApp()
  const documentPath = path.join(testDirectory, 'recent target.mold')

  await first.page.evaluate(() => window.ketcher!.setMolecule('CC'))
  await first.app.evaluate(({ dialog }, targetPath) => {
    dialog.showSaveDialog = async () => ({
      canceled: false,
      filePath: targetPath,
      filterIndex: 1,
    })
  }, documentPath)
  await clickMenu(first.app, 'save')
  await expect.poll(() => first.page.evaluate(() => window.desktopApi.getRecentFiles())).toEqual([
    documentPath,
  ])
  await first.app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async () => ({
      response: 1,
      checkboxChecked: false,
    })
  })
  await first.app.close().catch(() => undefined)

  const second = await launchApp()
  expect(await second.page.evaluate(() => window.desktopApi.getRecentFiles())).toEqual([
    documentPath,
  ])

  await second.app.evaluate(({ Menu, BrowserWindow }, targetPath) => {
    const fileMenu = Menu.getApplicationMenu()?.items.find(
      (item) => item.label === '文件',
    )
    const recentMenu = fileMenu?.submenu?.items.find(
      (item) => item.label === '最近文件',
    )
    const item = recentMenu?.submenu?.items.find((candidate) =>
      candidate.label?.includes('recent target.mold'),
    )
    const window = BrowserWindow.getAllWindows()[0]
    if (!item || !window) throw new Error('最近文件菜单项不存在')
    item.click(item, window, {})
  }, documentPath)
  await expect(second.page).toHaveTitle('recent target.mold - 分子设计（MolDesign）', {
    timeout: 30_000,
  })

  const originalBytes = await readFile(documentPath)
  const originalHash = createHash('sha256').update(originalBytes).digest('hex')
  const originalMtime = (await stat(documentPath)).mtimeMs
  await second.page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await expect(second.page).toHaveTitle(/^\*recent target\.mold/)
  await second.app.evaluate(({ dialog }) => {
    const main = globalThis as typeof globalThis & { __saveDialogCalls: number }
    main.__saveDialogCalls = 0
    dialog.showSaveDialog = async () => {
      main.__saveDialogCalls += 1
      return { canceled: true, filePath: '', filterIndex: 1 }
    }
  })
  await clickMenu(second.app, 'save')
  await expect.poll(() => second.app.evaluate(() => {
    return (globalThis as typeof globalThis & { __saveDialogCalls: number }).__saveDialogCalls
  })).toBe(1)
  await expect(second.page.getByTestId('document-state')).toHaveText('有未保存更改')
  await expect(second.page).toHaveTitle(/^\*recent target\.mold/)
  expect(await readFile(documentPath)).toEqual(originalBytes)
  expect((await stat(documentPath)).mtimeMs).toBe(originalMtime)
  const dirtyAfterCancel = await second.page.evaluate(() => document.title.startsWith('*'))

  await second.app.evaluate(({ dialog }, targetPath) => {
    const main = globalThis as typeof globalThis & { __saveDialogCalls: number }
    dialog.showSaveDialog = async () => {
      main.__saveDialogCalls += 1
      return {
        canceled: false,
        filePath: targetPath,
        filterIndex: 1,
      }
    }
  }, documentPath)
  await clickMenu(second.app, 'save')
  await expect.poll(() => second.app.evaluate(() => {
    return (globalThis as typeof globalThis & { __saveDialogCalls: number }).__saveDialogCalls
  })).toBe(2)
  await expect(second.page).toHaveTitle('recent target.mold - 分子设计（MolDesign）')
  const savedBytes = await readFile(documentPath)
  const savedHash = createHash('sha256').update(savedBytes).digest('hex')
  const savedMtime = (await stat(documentPath)).mtimeMs
  expect(savedHash).not.toBe(originalHash)

  await second.app.evaluate(({ dialog }, targetPath) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [targetPath] })
  }, documentPath)
  await clickMenu(second.app, 'open')
  await expect(second.page).toHaveTitle('recent target.mold - 分子设计（MolDesign）')
  await expect.poll(() => second.page.evaluate(() => ({
    atoms: window.ketcher!.editor.struct().atoms.size,
    bonds: window.ketcher!.editor.struct().bonds.size,
  }))).toEqual({ atoms: 3, bonds: 2 })
  await test.info().attach('recent-file-reauthorization.json', {
    body: JSON.stringify({ originalHash, originalMtime, dirtyAfterCancel, savedHash, savedMtime }, null, 2),
    contentType: 'application/json',
  })

  await clickMenu(second.app, 'recent-clear')
  expect(await second.page.evaluate(() => window.desktopApi.getRecentFiles())).toEqual(
    [],
  )
})

test('cancelling an Office Package target preserves the dirty source and disk bytes', async () => {
  const { app, page } = await launchApp()
  const documentPath = path.join(testDirectory, 'package-cancel.mold')
  await page.evaluate(() => window.ketcher!.setMolecule('CC'))
  await app.evaluate(({ dialog }, targetPath) => {
    dialog.showSaveDialog = async () => ({
      canceled: false,
      filePath: targetPath,
      filterIndex: 1,
    })
  }, documentPath)
  await clickMenu(app, 'save')
  await expect(page).toHaveTitle('package-cancel.mold - 分子设计（MolDesign）')
  const originalBytes = await readFile(documentPath)
  const originalHash = createHash('sha256').update(originalBytes).digest('hex')
  const originalMtime = (await stat(documentPath)).mtimeMs

  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await expect(page).toHaveTitle(/^\*package-cancel\.mold/)
  await app.evaluate(({ dialog }) => {
    dialog.showSaveDialog = async () => ({ canceled: true, filePath: '', filterIndex: 1 })
  })
  await clickMenu(app, 'office-insert-word')
  await page.waitForTimeout(300)

  await expect(page).toHaveTitle(/^\*package-cancel\.mold/)
  expect(await readFile(documentPath)).toEqual(originalBytes)
  expect((await stat(documentPath)).mtimeMs).toBe(originalMtime)
  await expect.poll(() => page.evaluate(() => ({
    atoms: window.ketcher!.editor.struct().atoms.size,
    bonds: window.ketcher!.editor.struct().bonds.size,
  }))).toEqual({ atoms: 3, bonds: 2 })
  await test.info().attach('package-cancel.json', {
    body: JSON.stringify({ originalHash, originalMtime, dirtyAfterCancel: true }, null, 2),
    contentType: 'application/json',
  })
})

test('opens a quoted startup file path containing spaces', async () => {
  const documentPath = path.join(testDirectory, 'startup with spaces.smi')
  await writeFile(documentPath, 'C1=CC=CC=C1', 'utf8')

  const { page } = await launchApp(`"${documentPath}"`)

  await expect(page).toHaveTitle('startup with spaces.smi - 分子设计（MolDesign）')
  const structure = await page.evaluate(() => ({
    atoms: window.ketcher!.editor.struct().atoms.size,
    bonds: window.ketcher!.editor.struct().bonds.size,
  }))
  expect(structure).toEqual({ atoms: 6, bonds: 6 })
})

test('opens a second-instance file in the existing window', async () => {
  const first = await launchApp()
  const documentPath = path.join(testDirectory, 'second instance.smi')
  await writeFile(documentPath, 'CCO', 'utf8')

  delete process.env.ELECTRON_RENDERER_URL
  const executablePath = process.env.MOLDESIGN_EXECUTABLE
  const env = {
    ...process.env,
    MOLDESIGN_USER_DATA_DIR: path.join(testDirectory, 'user-data'),
    MOLDESIGN_DIALOG_BACKEND: 'electron',
  }
  const second = await electron
    .launch(
      executablePath
        ? { executablePath, args: ['.', documentPath], env }
        : { args: ['dist-test', documentPath], cwd: process.cwd(), env },
    )
    .catch(() => null)
  if (second) {
    runningApps.push(second)
  }

  await expect(first.page).toHaveTitle('second instance.smi - 分子设计（MolDesign）')
  expect(await first.page.evaluate(() => window.ketcher!.getSmiles())).toBe('CCO')
  expect(
    await first.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length),
  ).toBe(1)
})

test('keeps startup file delivery isolated from OLE window readiness', async () => {
  const documentPath = path.join(testDirectory, 'mixed startup.smi')
  await writeFile(documentPath, 'CCO', 'utf8')
  const sessionId = `{${randomUUID()}}`
  const { app } = await launchApp(documentPath, [`--ole-session=${sessionId}`])

  let documentPage: Page | undefined
  await expect.poll(async () => {
    for (const page of app.windows()) {
      if ((await page.title()) === 'mixed startup.smi - 分子设计（MolDesign）') {
        documentPage = page
        return true
      }
    }
    return false
  }).toBe(true)
  if (!documentPage) throw new Error('普通文档窗口未收到启动文件')
  const ket = await documentPage.evaluate(() => window.ketcher!.getKet())
  expect(JSON.parse(ket).mol0.atoms).toHaveLength(3)
  expect(
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length),
  ).toBe(2)
})
