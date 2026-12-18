import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { chromium, expect, test, type Page } from '@playwright/test'
import { closeApps, expectStructure, launchApp, mockSaveDialog, saveThroughToolbar, waitForTabEditor } from './helpers'
import { canvasAtomFill } from './helpers/presentation'

test.afterEach(closeApps)

function draftCount(page: Page): Promise<number> {
  return page.evaluate(() => new Promise<number>((resolve, reject) => {
    const open = indexedDB.open('moldesign-recovery', 2)
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const transaction = db.transaction('tab-drafts')
      const count = transaction.objectStore('tab-drafts').count()
      transaction.oncomplete = () => { db.close(); resolve(count.result) }
      transaction.onabort = () => { db.close(); reject(transaction.error) }
    }
  }))
}

function recoveryDialog(page: Page) {
  return page.getByRole('dialog', { name: '恢复未保存的文档' })
}

async function drawEthanol(page: Page): Promise<void> {
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await expectStructure(page, 3, 2)
  await expect(page.getByTestId('document-state')).toHaveText('有未保存更改')
}

test('渲染进程崩溃后恢复两个标签及氧原子颜色', async () => {
  const { app, page } = await launchApp()
  await drawEthanol(page)
  await page.evaluate(() => window.ketcher!.editor.selection({ atoms: [2] }))
  await page.getByRole('button', { name: '颜色', exact: true }).click()
  await page.getByRole('textbox', { name: '颜色十六进制' }).fill('#D93025')
  await page.getByRole('button', { name: '应用颜色', exact: true }).click()
  await expect.poll(() => canvasAtomFill(page, 'O')).toContain('rgb(217, 48, 37)')

  await page.getByTestId('new-document-tab').click()
  await waitForTabEditor(page, page.getByRole('tab').nth(1))
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  await expectStructure(page, 6, 6)
  await expect.poll(() => draftCount(page), { timeout: 20_000 }).toBe(2)

  await app!.evaluate(async ({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents
    const loaded = new Promise<void>((resolve) => contents.once('did-finish-load', () => resolve()))
    contents.forcefullyCrashRenderer()
    await loaded
  })
  // Playwright permanently marks the original Page as crashed. Attach again to the reloaded target.
  const [port] = (await readFile(test.info().outputPath('user-data', 'DevToolsActivePort'), 'utf8')).split(/\r?\n/)
  const connection = await chromium.connectOverCDP(`http://127.0.0.1:${port}`)
  try {
    const [reloaded] = connection.contexts()[0].pages()
    const recovery = recoveryDialog(reloaded)
    await expect(recovery).toBeVisible()
    await expect(recovery.getByTestId('recovery-draft')).toHaveCount(2)
    await recovery.getByTestId('recovery-restore-all').click()
    const tabs = reloaded.locator('.document-tab').filter({ hasText: /-恢复副本\.mold/ })
    await expect(tabs).toHaveCount(2)
    await expect(reloaded.getByTestId('document-state')).not.toHaveText('正在处理文档')
    const atomCounts: number[] = []
    for (const tab of await tabs.all()) {
      await tab.locator('.document-tab-name').click()
      await waitForTabEditor(reloaded, tab)
      const size = await reloaded.evaluate(() => window.ketcher!.editor.struct().atoms.size)
      atomCounts.push(size)
      if (size === 3) await expect.poll(() => canvasAtomFill(reloaded, 'O')).toContain('rgb(217, 48, 37)')
    }
    expect(atomCounts.sort((a, b) => a - b)).toEqual([3, 6])
    expect(await readFile(test.info().outputPath('user-data', 'moldesign-crash.log'), 'utf8')).toMatch(/\S+ \S+ -?\d+/)
  } finally {
    await connection.close()
  }
})

test('强制结束主进程后使用同一用户目录恢复草稿', async () => {
  const { app, page } = await launchApp()
  await drawEthanol(page)
  await expect.poll(() => draftCount(page), { timeout: 20_000 }).toBe(1)
  const process = app!.process()
  const exited = once(process, 'exit')
  if (globalThis.process.platform === 'win32') {
    // The Windows launcher and Chromium children share the profile until the whole test app exits.
    expect(process.pid).toBeDefined()
    execFileSync('taskkill.exe', ['/PID', String(process.pid), '/T', '/F'], { windowsHide: true })
  } else {
    expect(process.kill()).toBe(true)
  }
  await exited

  // launchApp derives user-data from the current test, so both launches reuse it.
  const { page: reopened } = await launchApp()
  const recovery = recoveryDialog(reopened)
  await expect(recovery.getByTestId('recovery-draft')).toHaveCount(1)
  await recovery.getByRole('button', { name: '恢复', exact: true }).click()
  await expect(reopened).toHaveTitle(/-恢复副本\.mold/)
  await expectStructure(reopened, 3, 2)
})

test('关窗选择不保存会清除草稿，重启不弹恢复提示', async () => {
  const { app, page } = await launchApp()
  await drawEthanol(page)
  await expect.poll(() => draftCount(page), { timeout: 20_000 }).toBe(1)
  const exited = once(app!.process(), 'exit')
  await app!.evaluate(({ BrowserWindow, dialog }) => {
    dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false })
    BrowserWindow.getAllWindows()[0].close()
  })
  await exited

  const { page: reopened } = await launchApp()
  expect(await draftCount(reopened)).toBe(0)
  await expect(recoveryDialog(reopened)).toBeHidden()
})

test('保存为 .mold 后删除对应草稿', async () => {
  const { app, page } = await launchApp()
  await drawEthanol(page)
  await expect.poll(() => draftCount(page), { timeout: 20_000 }).toBe(1)
  const file = test.info().outputPath('saved.mold')
  await mockSaveDialog(app!, file, 'mold')
  await saveThroughToolbar(page)
  await expect(page.getByTestId('document-state')).toHaveText('文档已保存')
  expect((await readFile(file)).length).toBeGreaterThan(0)
  await expect.poll(() => draftCount(page)).toBe(0)
})

test('记录 Electron 诊断版写入 10、100 和 1001 原子草稿的耗时', async ({}, testInfo) => {
  const { page } = await launchApp()
  const measurements: { atoms: number; durationMs: number }[] = []
  for (const atoms of [10, 100, 1001]) {
    await page.evaluate(async (count) => {
      const columns = 32
      const structure = {
        root: { nodes: [{ $ref: 'mol0' }] },
        mol0: {
          type: 'molecule',
          atoms: Array.from({ length: count }, (_, index) => {
            const row = Math.floor(index / columns)
            const col = index % columns
            return { label: 'C', location: [(row % 2 === 0 ? col : columns - 1 - col) * 1.5, -row * 1.5, 0] }
          }),
          bonds: Array.from({ length: count - 1 }, (_, index) => ({ type: 1, atoms: [index, index + 1] })),
        },
      }
      await window.ketcher!.setMolecule(JSON.stringify(structure))
    }, atoms)
    await expectStructure(page, atoms, atoms - 1)
    const durationMs = await page.evaluate(() => new Promise<number>((resolve, reject) => {
      const put = IDBObjectStore.prototype.put
      const start = performance.now()
      IDBObjectStore.prototype.put = function (value: unknown, key?: IDBValidKey) {
        const request = put.call(this, value, key)
        if (this.name === 'tab-drafts') {
          IDBObjectStore.prototype.put = put
          this.transaction.addEventListener('complete', () => resolve(performance.now() - start), { once: true })
          this.transaction.addEventListener('abort', () => reject(this.transaction.error), { once: true })
        }
        return request
      }
      window.dispatchEvent(new Event('blur'))
    }))
    measurements.push({ atoms, durationMs })
  }
  console.log('S01.6b captureActiveDraft', JSON.stringify(measurements))
  await testInfo.attach('autosave-performance', { body: JSON.stringify(measurements, null, 2), contentType: 'application/json' })
})
