import { chromium, expect, test, type Page } from '@playwright/test'
import { closeApps, expectStructure, isBrowser, launchApp, waitForTabEditor } from './helpers'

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

test('稍后处理和 Esc 保留草稿，再次重载可以全部放弃', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await expectStructure(page, 3, 2)
  await expect.poll(() => draftCount(page), { timeout: 20_000 }).toBe(1)
  const recovery = page.getByRole('dialog', { name: '恢复未保存的文档' })

  await page.reload()
  await expect(recovery).toBeVisible()
  await expect(recovery.getByTestId('recovery-draft')).toHaveCount(1)
  await recovery.getByTestId('recovery-later').click()
  await expect(recovery).toBeHidden()
  expect(await draftCount(page)).toBe(1)

  await page.reload()
  await expect(recovery).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(recovery).toBeHidden()
  expect(await draftCount(page)).toBe(1)

  await page.reload()
  await expect(recovery).toBeVisible()
  await recovery.getByTestId('recovery-discard-all').click()
  await expect(recovery).toBeHidden()
  await expect.poll(() => draftCount(page)).toBe(0)
})

type DraftSnapshot = { draftId: string; revision: number; ket: string }

function readDrafts(page: Page): Promise<DraftSnapshot[]> {
  return page.evaluate(() => new Promise<DraftSnapshot[]>((resolve, reject) => {
    const open = indexedDB.open('moldesign-recovery', 2)
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const transaction = db.transaction('tab-drafts')
      const request = transaction.objectStore('tab-drafts').getAll()
      transaction.oncomplete = () => { db.close(); resolve(request.result) }
      transaction.onabort = () => { db.close(); reject(transaction.error) }
    }
  }))
}

function ketAtMoleculeOrigin(ket: string) {
  const parsed: { mol0: {
    atoms: { location: [number, number, number] }[]
    stereoFlagPosition?: { x: number; y: number; z: number }
  } } = JSON.parse(ket)
  // The editor centers a restored document. Compare the structure and relative geometry.
  const [x, y, z] = parsed.mol0.atoms[0].location
  const coordinate = (value: number) => Number(value.toFixed(7))
  for (const atom of parsed.mol0.atoms) {
    const [atomX, atomY, atomZ] = atom.location
    atom.location = [coordinate(atomX - x), coordinate(atomY - y), coordinate(atomZ - z)]
  }
  const flag = parsed.mol0.stereoFlagPosition
  if (flag) {
    flag.x = coordinate(flag.x - x)
    flag.y = coordinate(flag.y + y)
    flag.z = coordinate(flag.z - z)
  }
  return parsed
}

async function checkFailedDraftSwitch(page: Page) {
  const tabs = page.getByRole('tab')
  const a = tabs.nth(0)
  const b = tabs.nth(1)
  await page.evaluate(() => window.ketcher!.setMolecule('CC'))
  await expectStructure(page, 2, 1)
  await expect.poll(() => draftCount(page), { timeout: 20_000 }).toBe(1)
  const [initial] = await readDrafts(page)

  await page.getByTestId('new-document-tab').click()
  await waitForTabEditor(page, b)
  await page.evaluate(() => window.ketcher!.setMolecule('C1CC1'))
  await expectStructure(page, 3, 3)
  await a.locator('.document-tab-name').click()
  await waitForTabEditor(page, a)
  expect((await readDrafts(page)).filter(({ draftId }) => draftId !== initial.draftId)).toHaveLength(1)
  const other = (await readDrafts(page)).find(({ draftId }) => draftId !== initial.draftId)!

  const injected = await page.evaluateHandle(({ draftId, revision }) => {
    const put = IDBObjectStore.prototype.put
    const state = { failures: 0 }
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
      const draft = value as DraftSnapshot
      if (state.failures === 0 && this.name === 'tab-drafts' && draft?.draftId === draftId && draft.revision > revision) {
        state.failures++
        IDBObjectStore.prototype.put = put
        throw new DOMException('F-095 injected draft write failure', 'QuotaExceededError')
      }
      return Reflect.apply(put, this, key === undefined ? [value] : [value, key])
    }
    return state
  }, initial)
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await expectStructure(page, 3, 2)
  const expectedKet = await page.evaluate(() => window.ketcher!.getKet())
  await b.locator('.document-tab-name').click()
  await waitForTabEditor(page, b)
  await expectStructure(page, 3, 3)
  expect(await injected.evaluate(({ failures }) => failures)).toBe(1)
  await expect.poll(async () => (await readDrafts(page)).find(({ draftId }) => draftId === initial.draftId)?.revision, {
    message: '保持 B 活动期间补存 A 的新修订',
    timeout: 10_000,
  }).toBeGreaterThan(initial.revision)
  const drafts = await readDrafts(page)
  expect(JSON.parse(drafts.find(({ draftId }) => draftId === initial.draftId)!.ket)).toEqual(JSON.parse(expectedKet))
  expect(JSON.parse(drafts.find(({ draftId }) => draftId === other.draftId)!.ket)).toEqual(JSON.parse(other.ket))
  await expect(b).toHaveAttribute('aria-selected', 'true')

  const context = page.context()
  const url = page.url()
  const cdp = await context.newCDPSession(page)
  const crashed = page.waitForEvent('crash')
  void cdp.send('Page.crash').catch(() => undefined)
  await crashed
  await page.close()
  const reopened = await context.newPage()
  await reopened.goto(url)
  await reopened.getByTestId(`recovery-restore-${initial.draftId}`).click()
  await expectStructure(reopened, 3, 2)
  await expect.poll(async () => ketAtMoleculeOrigin(await reopened.evaluate(() => window.ketcher!.getKet())))
    .toEqual(ketAtMoleculeOrigin(expectedKet))
}

test('F-095 切换标签写草稿失败后，停在 B 也会补存和恢复 A 的最后修订', async ({}, info) => {
  test.skip(!isBrowser(), '使用 Chromium 协议崩溃隔离 Web 页面')
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE })
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await context.newPage()
    const port = info.project.name === 'web-prod' ? 5218 : 5217
    await page.goto(process.env.MOLDESIGN_WEB_URL ?? `http://127.0.0.1:${port}/`)
    await expect(page.getByTestId('editor-status')).toHaveText(/分子结构编辑器已就绪|Molecular structure editor ready/, { timeout: 45_000 })
    await checkFailedDraftSwitch(page)
  } finally {
    await browser.close()
  }
})
