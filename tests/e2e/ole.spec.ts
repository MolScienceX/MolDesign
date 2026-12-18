import { execFileSync, spawn } from 'node:child_process'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import {
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test'
import { _electron as electron } from 'playwright'
import { decodeOleContainer } from '../../packages/core/src/services/office/oleContainer'
import { moldBase64ToBytes, parseMoldContainer } from '../../packages/core/src/services/document/mold/moldContainer'

function embeddedKet(payload: string): string {
  const embedded = payload.trimStart().startsWith('"') ? JSON.parse(payload) as string : payload
  const container = decodeOleContainer(embedded)
  return container ? parseMoldContainer(moldBase64ToBytes(container)).ket : embedded
}

const testDirectory = path.resolve('test-results', 'ole-editing')
const runningApps: ElectronApplication[] = []

function oleServerPath() {
  return process.env.MOLDESIGN_EXECUTABLE
    ? path.join(path.dirname(process.env.MOLDESIGN_EXECUTABLE), 'resources/ole/x64/MolDesign.Ole.exe')
    : path.resolve('resources/ole/x64/MolDesign.Ole.exe')
}

async function launchApp() {
  delete process.env.ELECTRON_RENDERER_URL
  delete process.env.MOLDESIGN_OLE_NO_UI
  const executablePath = process.env.MOLDESIGN_EXECUTABLE
  const env = {
    ...process.env,
    MOLDESIGN_USER_DATA_DIR: path.join(testDirectory, 'user-data'),
    MOLDESIGN_DIALOG_BACKEND: 'electron',
  }
  const app = await electron.launch(
    executablePath
      ? { executablePath, env }
      : { args: ['dist-test'], cwd: process.cwd(), env },
  )
  runningApps.push(app)
  const page = await app.firstWindow()
  await page.waitForFunction(() => Boolean(window.ketcher), undefined, {
    timeout: 45_000,
  })
  return app
}

function runOfficeSession(mode: 'commit' | 'discard') {
  const inspectorPath = path.resolve('resources/ole/x64/MolDesign.OleStorageInspect.exe')
  const child = spawn(
    path.resolve('test-results/office/OleEditingHost.exe'),
    [testDirectory, inspectorPath, mode],
    {
      env: {
        ...process.env,
        MOLDESIGN_USER_DATA_DIR: path.join(testDirectory, 'user-data'),
    MOLDESIGN_DIALOG_BACKEND: 'electron',
      },
      windowsHide: true,
    },
  )
  let output = ''
  child.stdout.on('data', (chunk: Buffer) => {
    output += chunk.toString('utf8')
  })
  child.stderr.on('data', (chunk: Buffer) => {
    output += chunk.toString('utf8')
  })
  const done = new Promise<void>((resolve, reject) => {
    child.once('error', reject)
    child.once('close', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`Office ${mode} 失败（${code}）：${output}`))
    })
  })
  void done.catch(() => undefined)
  return { child, done }
}

async function waitForOleWindow(app: ElectronApplication, previous: Set<Page>) {
  let olePage: Page | undefined
  try {
    await expect.poll(async () => {
      for (const page of app.windows()) {
        if (!previous.has(page) && (await page.title()).includes('Office 分子对象 - 分子设计（MolDesign）')) {
          olePage = page
          return true
        }
      }
      return false
    }, { timeout: 45_000 }).toBe(true)
  } catch (error) {
    console.log('OLE window diagnostics', await Promise.all(app.windows().map(async (page) => ({
      title: await page.title(),
      alerts: await page.locator('[role="alert"]').allTextContents(),
    }))))
    throw error
  }
  if (!olePage) throw new Error('未找到 OLE 编辑窗口')
  await olePage.waitForFunction(() => Boolean(window.ketcher))
  return olePage
}

test.beforeEach(async () => {
  await rm(testDirectory, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 })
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

test.afterAll(async () => {
  await rm(testDirectory, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 })
})

test('commits and discards Word OLE edits without stale sessions', async () => {
  test.setTimeout(90_000)
  const serverPath = oleServerPath()
  execFileSync('powershell.exe', [
    '-NoProfile',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    path.resolve('tests/native/Build-OleEditingHost.ps1'),
  ])
  execFileSync(serverPath, ['/RegServer'])
  let officeChildren: ReturnType<typeof runOfficeSession>[] = []
  try {
    const app = await launchApp()
    const page = await app.firstWindow()
    await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
    await page.keyboard.press('Control+A')
    const selection = await page.evaluate(() => window.ketcher!.editor.selection())
    expect(selection?.atoms?.length ?? 0).toBeGreaterThan(0)
    await page.keyboard.press('Control+C')
    await expect.poll(() => page.evaluate(() => window.desktopApi.readKetClipboard().catch(() => ''))).toContain('mol0')

    const commitSession = runOfficeSession('commit')
    officeChildren.push(commitSession)
    const commitFailure = commitSession.done.then(
      () => { throw new Error('Office commit host exited before an OLE editor window appeared') },
      (error) => { throw error },
    )
    const commitPage = await Promise.race([waitForOleWindow(app, new Set(app.windows())), commitFailure])
    expect(
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length),
    ).toBe(2)
    await commitPage.evaluate(() => window.ketcher!.setMolecule('CCN'))
    await expect(commitPage.getByTestId('document-state')).toHaveText('有未保存更改')
    await commitPage.bringToFront()
    await app.evaluate(({ BrowserWindow }) => {
      const windows = BrowserWindow.getAllWindows().filter((candidate) =>
        candidate.title.includes('Office 分子对象'),
      )
      for (const window of windows) {
        window.webContents.send('menu:action', 'save')
      }
    })
    await expect(commitPage.getByRole('alert')).toContainText('关闭编辑窗口并确认保存后，才会更新宿主中的分子对象')
    await expect(commitPage.getByTestId('document-state')).toHaveText('有未保存更改')
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false })
    })
    const commitClosed = commitPage.waitForEvent('close')
    await app.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows().find((candidate) =>
        candidate.title.includes('Office 分子对象'),
      )
      window?.close()
    })
    await commitClosed
    await writeFile(path.join(testDirectory, 'commit.ready'), 'ready', 'utf8')
    await commitSession.done
    const committedPayload = await readFile(path.join(testDirectory, 'commit.ket'), 'utf8')
    expect(embeddedKet(committedPayload)).toMatch(/"label"\s*:\s*"N"/)

    const discardSession = runOfficeSession('discard')
    officeChildren.push(discardSession)
    const discardFailure = discardSession.done.then(
      () => { throw new Error('Office discard host exited before an OLE editor window appeared') },
      (error) => { throw error },
    )
    const discardPage = await Promise.race([waitForOleWindow(app, new Set([commitPage])), discardFailure])
    expect(
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length),
    ).toBe(2)
    await discardPage.evaluate(() => window.ketcher!.setMolecule('CCC'))
    await expect(discardPage.getByTestId('document-state')).toHaveText('有未保存更改')
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false })
    })
    const closed = discardPage.waitForEvent('close')
    await app.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows().find((candidate) =>
        candidate.title.includes('Office 分子对象'),
      )
      window?.close()
    })
    await closed
    await writeFile(path.join(testDirectory, 'discard.ready'), 'ready', 'utf8')
    await discardSession.done

    const discardedPayload = await readFile(path.join(testDirectory, 'discard.ket'), 'utf8')
    expect(discardedPayload).toBe(committedPayload)
    officeChildren = []
  } finally {
    for (const session of officeChildren) {
      if (session.child.exitCode === null) session.child.kill()
    }
    execFileSync(serverPath, ['/UnregServer'])
  }
})
