import { randomUUID } from 'node:crypto'
import { strFromU8, unzipSync } from 'fflate'
import { expect, test, type Page } from '@playwright/test'
import { closeApps, expectStructure, launchApp } from './helpers'
import { decodeOleContainer } from '../../packages/core/src/services/office/oleContainer'
import { moldBase64ToBytes, parseMoldContainer } from '../../packages/core/src/services/document/mold/moldContainer'

test.afterEach(closeApps)

async function draftIds(page: Page, seed = false) {
  return page.evaluate((initial) => new Promise<string[]>((resolve, reject) => {
    const open = indexedDB.open('moldesign-recovery', 2)
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction('tab-drafts', initial ? 'readwrite' : 'readonly')
      const store = tx.objectStore('tab-drafts')
      if (initial) {
        for (const draftId of ['prior-ole', 'prior-standard']) {
          store.put({
            version: 1, draftId, windowSessionId: 'previous', source: null,
            documentName: draftId === 'prior-ole' ? 'Office 分子对象' : 'A.mold',
            savedAt: new Date().toISOString(),
          })
        }
      }
      const all = store.getAllKeys()
      tx.oncomplete = () => { db.close(); resolve(all.result.map(String).sort()) }
      tx.onabort = () => { db.close(); reject(tx.error) }
    }
  }), seed)
}

test('Office 专窗直达所选结构，保存全部只清本次草稿，普通主窗仍可恢复', async () => {
  test.skip(process.platform !== 'win32', 'Windows OLE')
  test.setTimeout(100_000)
  const { app, page } = await launchApp()
  if (!app) throw new Error('需要 Electron 入口')
  // Exercise the actual shell and renderer, with an isolated profile and in-memory host.
  // No real clipboard, registration or Office documents are needed here.
  await app.evaluate(({ ipcMain, dialog }) => {
    let embedded = ''
    let committedPreview = ''
    for (const channel of ['office:copy', 'clipboard:fingerprint', 'ole:read', 'ole:commit']) {
      ipcMain.removeHandler(channel)
    }
    ipcMain.handle('office:copy', (_event, payload) => { embedded = payload.OleKet; return 'ole' })
    ipcMain.handle('clipboard:fingerprint', () => null)
    ipcMain.handle('ole:read', (_event, id) => id === 'test-preview' ? committedPreview : embedded)
    ipcMain.handle('ole:commit', (_event, payload) => {
      embedded = payload.ket
      committedPreview = payload.svg
    })
    dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false })
  })
  await page.evaluate(() => window.ketcher!.setMolecule('Cc1ccccc1'))
  await page.evaluate(() => window.ketcher!.editor.selection('all'))
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].webContents.send('menu:action', 'office-copy')
  })
  await expect(page.getByRole('alert')).toContainText('已复制可编辑对象')
  // Make sure the source document has its own live draft as well.
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await expect.poll(async () => (await draftIds(page)).length).toBe(1)
  const existing = await draftIds(page, true)
  expect(existing).toHaveLength(3)
  for (const count of [7, 11]) {
    const created = app.waitForEvent('window')
    await app.evaluate(({ app }, token) => {
      app.emit('second-instance', {}, [process.execPath, '--ole-session=' + token], process.cwd(), {})
    }, '{' + randomUUID() + '}')
    const edit = await created
    await expect(edit.getByTestId('editor-status')).toHaveText(/分子结构编辑器已就绪|editor ready/, { timeout: 45_000 })
    await expectStructure(edit, count, count)
    await expect(edit.getByTestId('recovery-draft')).toHaveCount(0)
    await expect(edit.getByRole('alert')).toHaveCount(0)
    const embedded = await edit.evaluate(() => window.desktopApi.openOleSession('local'))
    const parsed = parseMoldContainer(moldBase64ToBytes(decodeOleContainer(embedded)!))
    expect(parsed.warnings).toEqual([])
    expect(parsed.style).not.toHaveProperty('zoom')
    if (count === 7) {
      // At this size the molecule's model coordinates overflow both axes
      // of the temporary export canvas. A scrollbar used to enter the EMF.
      await (await app.browserWindow(edit)).evaluate(win => win.setContentSize(2048, 2000))
      await expect.poll(() => edit.evaluate(() => [innerWidth, innerHeight])).toEqual([2048, 2000])
      await edit.evaluate(() => window.ketcher!.setMolecule('Cc1ccc(CCCC)cc1'))
      await expectStructure(edit, 11, 11)
      await edit.evaluate(() => window.dispatchEvent(new Event('blur')))
      await expect.poll(async () => (await draftIds(page)).length).toBe(4)
    } else {
      const zip = unzipSync(moldBase64ToBytes(decodeOleContainer(embedded)!))
      const preview = strFromU8(zip['previews/preview.svg'])
      expect(await edit.evaluate(() => window.desktopApi.openOleSession('test-preview'))).toBe(preview)
      expect(preview).not.toContain('#b2bbc3')
      const size = await edit.evaluate(svg => {
        const root = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement
        return [Number(root.getAttribute('width')), Number(root.getAttribute('height'))]
      }, preview)
      expect(size[0]).toBeGreaterThan(80)
      expect(size[0]).toBeLessThan(300)
      expect(size[1]).toBeGreaterThan(20)
      expect(size[1]).toBeLessThan(160)
    }
    const closed = edit.waitForEvent('close')
    const handle = await app.browserWindow(edit)
    await handle.evaluate(window => window.close())
    await closed
    expect(await draftIds(page)).toEqual(existing)
  }
  await page.reload()
  await expect(page.getByTestId('recovery-draft')).toHaveCount(3, { timeout: 30_000 })
  await page.getByTestId('recovery-later').click()
  expect(await draftIds(page)).toEqual(existing)
})
