import { chromium, expect, test, type BrowserContext, type Page, type TestInfo } from '@playwright/test'
import type { DraftRecord } from '../../packages/core/src/services/document/autosave'
import { expectStructure, isBrowser } from './helpers'

const databaseName = 'moldesign-recovery'
const lockPrefix = 'moldesign:autosave:'

// The on-disk reader must handle malformed values from other versions or damaged records.
type DraftWithLockMarker = Omit<DraftRecord, 'lockedSessionId'> & { lockedSessionId?: unknown }

test.beforeEach(() => {
  test.skip(!isBrowser(), '在同一隔离 Chromium 配置中核对 Web Locks 与 IndexedDB')
})

function recovery(page: Page) {
  return page.getByRole('dialog', { name: '恢复未保存的文档' })
}

function drafts(page: Page): Promise<DraftRecord[]> {
  return page.evaluate((name) => new Promise<DraftRecord[]>((resolve, reject) => {
    const open = indexedDB.open(name, 2)
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const database = open.result
      const transaction = database.transaction('tab-drafts', 'readonly')
      const request = transaction.objectStore('tab-drafts').getAll()
      transaction.oncomplete = () => { database.close(); resolve(request.result) }
      transaction.onabort = () => { database.close(); reject(transaction.error) }
    }
  }), databaseName)
}

function writeDraft(page: Page, record: DraftWithLockMarker, heartbeatAt?: number): Promise<void> {
  return page.evaluate(({ record, heartbeatAt, name }) => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open(name, 2)
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const database = open.result
      const names = heartbeatAt === undefined ? ['tab-drafts'] : ['tab-drafts', 'sessions']
      const transaction = database.transaction(names, 'readwrite')
      transaction.objectStore('tab-drafts').put(record)
      if (heartbeatAt !== undefined) {
        transaction.objectStore('sessions').put({ windowSessionId: record.windowSessionId, heartbeatAt })
      }
      transaction.oncomplete = () => { database.close(); resolve() }
      transaction.onabort = () => { database.close(); reject(transaction.error) }
    }
  }), { name: databaseName, record, heartbeatAt })
}

function queueWriteBeforeDraftCleanup(page: Page, next: DraftWithLockMarker) {
  return page.evaluateHandle((record) => {
    const original = IDBDatabase.prototype.transaction
    const state = { written: false }
    IDBDatabase.prototype.transaction = function (this: IDBDatabase, scope: string | string[], mode?: IDBTransactionMode, options?: IDBTransactionOptions) {
      if (mode === 'readwrite' && (scope === 'tab-drafts' || scope.includes('tab-drafts'))) {
        IDBDatabase.prototype.transaction = original
        const writer = original.call(this, 'tab-drafts', 'readwrite')
        writer.objectStore('tab-drafts').put(record)
        writer.oncomplete = () => { state.written = true }
      }
      return original.call(this, scope, mode, options)
    }
    return state
  }, next)
}

async function withPages(
  info: TestInfo,
  run: (context: BrowserContext, writer: Page, record: DraftRecord, url: string) => Promise<void>,
  writerLock?: 'denied' | 'absent' | 'pending',
) {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE })
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const writer = await context.newPage()
    if (writerLock === 'absent') {
      await writer.addInitScript(() => Object.defineProperty(navigator, 'locks', { value: undefined }))
    } else if (writerLock) {
      await writer.addInitScript(({ prefix, state }) => {
        const request = navigator.locks.request.bind(navigator.locks)
        Object.defineProperty(navigator.locks, 'request', {
          value(name: string, ...args: unknown[]) {
            if (!name.startsWith(prefix)) return Reflect.apply(request, navigator.locks, [name, ...args])
            document.documentElement?.setAttribute(`data-lock-${state}`, name)
            if (state === 'pending') return new Promise(() => undefined)
            return Promise.reject(new Error('F-093: writer lock denied'))
          },
        })
      }, { prefix: lockPrefix, state: writerLock })
    }
    await writer.addInitScript(() => {
      const put = IDBObjectStore.prototype.put
      IDBObjectStore.prototype.put = function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
        if (this.name === 'sessions') value = { ...value as object, heartbeatAt: Date.now() - 31_000 }
        return Reflect.apply(put, this, key === undefined ? [value] : [value, key])
      }
    })
    const port = info.project.name === 'web-prod' ? 5218 : 5217
    const url = process.env.MOLDESIGN_WEB_URL ?? `http://127.0.0.1:${port}/`
    await writer.goto(url)
    await expect(writer.getByTestId('editor-status')).toHaveText(/分子结构编辑器已就绪|Molecular structure editor ready/, { timeout: 45_000 })
    await writer.evaluate(() => window.ketcher!.setMolecule('CCO'))
    await expectStructure(writer, 3, 2)
    await expect.poll(() => drafts(writer), { timeout: 20_000 }).toHaveLength(1)
    const [record] = await drafts(writer)
    await run(context, writer, record, url)
  } finally {
    await browser.close()
  }
}

test('F-093 真实同源锁压过过期心跳，释放时新鲜心跳不隐去草稿', async ({}, info) => {
  await withPages(info, async (context, writer, record, url) => {
    const retired = { ...record, draftId: 'retired-draft', windowSessionId: 'retired-session', documentName: '已退出对照' }
    await writeDraft(writer, retired)
    const reader = await context.newPage()
    await reader.goto(url)
    const dialog = recovery(reader)
    await expect(dialog.getByTestId('recovery-restore-retired-draft')).toBeVisible()
    const lockName = lockPrefix + record.windowSessionId
    const heldByWriter = () => reader.evaluate(async (name) =>
      (await navigator.locks.query()).held?.some((lock) => lock.name === name), lockName)
    expect(await heldByWriter()).toBe(true)
    const heartbeatAge = await reader.evaluate(({ name, sessionId }) => new Promise<number>((resolve, reject) => {
      const open = indexedDB.open(name, 2)
      open.onerror = () => reject(open.error)
      open.onsuccess = () => {
        const database = open.result
        const transaction = database.transaction('sessions')
        const request = transaction.objectStore('sessions').get(sessionId)
        transaction.oncomplete = () => { database.close(); resolve(Date.now() - request.result.heartbeatAt) }
        transaction.onabort = () => { database.close(); reject(transaction.error) }
      }
    }), { name: databaseName, sessionId: record.windowSessionId })
    expect(heartbeatAge).toBeGreaterThan(30_000)
    const restore = dialog.getByTestId(`recovery-restore-${record.draftId}`)
    await expect(restore).toHaveCount(0)

    await writer.close()
    await expect.poll(heldByWriter).toBe(false)
    await writeDraft(reader, record, Date.now())
    await reader.reload()
    await expect(restore).toBeVisible()
    expect(record).toHaveProperty('lockedSessionId', record.windowSessionId)
  })
})

for (const action of ['discard', 'restore'] as const) {
  test(`F-093 所选草稿中一份已改变时整批 ${action} 失效`, async ({}, info) => {
    await withPages(info, async (context, writer, record, url) => {
      const companion = { ...record, draftId: 'unchanged-draft', windowSessionId: 'unchanged-session', documentName: '同批未改' }
      await writeDraft(writer, companion)
      const reader = await context.newPage()
      await reader.addInitScript(() => Object.defineProperty(navigator, 'locks', { value: undefined }))
      await reader.goto(url)
      const dialog = recovery(reader)
      await expect(dialog.getByTestId('recovery-draft')).toHaveCount(2)

      const newer = action === 'restore'
        ? { ...record, windowSessionId: 'different-session', savedAt: new Date().toISOString(), documentName: '同修订新会话' }
        : { ...record, revision: record.revision + 1, savedAt: new Date().toISOString(), documentName: '更晚修订' }
      await writeDraft(writer, newer)
      await dialog.getByTestId(`recovery-${action}-all`).click()
      await expect(dialog.getByText(newer.documentName, { exact: true })).toBeVisible()
      await expect(dialog.getByTestId('recovery-draft')).toHaveCount(2)
      expect(await drafts(reader)).toEqual(expect.arrayContaining([newer, companion]))
      expect(await drafts(reader)).toHaveLength(2)
    })
  })
}

for (const lockState of ['absent', 'query-error'] as const) {
  test(`F-093 ${lockState} 归属不明仅可恢复为副本`, async ({}, info) => {
    await withPages(info, async (context, _writer, record, url) => {
      const reader = await context.newPage()
      await reader.addInitScript((state) => {
        if (state === 'absent') Object.defineProperty(navigator, 'locks', { value: undefined })
        else LockManager.prototype.query = () => Promise.reject(new Error('F-093 injected lock query failure'))
      }, lockState)
      await reader.goto(url)
      const dialog = recovery(reader)
      const restore = dialog.getByTestId(`recovery-restore-${record.draftId}`)
      await expect(restore).toBeVisible({ timeout: 15_000 })
      const source = (await drafts(reader)).find(({ draftId }) => draftId === record.draftId)
      expect(source).toEqual(expect.objectContaining({ draftId: record.draftId, ket: record.ket }))
      await restore.click()
      await expect(dialog).toBeHidden()
      await expectStructure(reader, 3, 2)
      await expect.poll(() => drafts(reader)).toEqual(expect.arrayContaining([
        source,
        expect.objectContaining({ draftId: expect.not.stringMatching(record.draftId), ket: record.ket }),
      ]))
    })
  })
}

for (const action of ['restore', 'discard'] as const) {
  test(`F-093 写入方取锁失败而恢复方可查锁，${action} 不能删除活动原稿`, async ({}, info) => {
    await withPages(info, async (context, writer, record, url) => {
      const lockName = lockPrefix + record.windowSessionId
      await expect(writer.locator('html')).toHaveAttribute('data-lock-denied', lockName)
      const control = { ...record, draftId: 'retired-control', windowSessionId: 'closed-control', documentName: '独立退出对照' }
      await writeDraft(writer, control)
      const reader = await context.newPage()
      await reader.goto(url)
      const dialog = recovery(reader)
      await expect(dialog.getByTestId('recovery-restore-retired-control')).toBeVisible()
      const held = await reader.evaluate(async () => (await navigator.locks.query()).held?.map(lock => lock.name))
      expect(held).toBeDefined()
      expect(held).not.toContain(lockName)
      const before = (await drafts(reader)).find(draft => draft.draftId === record.draftId)
      expect(before).toMatchObject({ windowSessionId: record.windowSessionId, ket: record.ket })
      const button = dialog.getByTestId(`recovery-${action}-${record.draftId}`)
      const offered = (await button.count()) > 0 && await button.isEnabled()
      if (offered) {
        const originalDialog = await dialog.evaluateHandle(element => element)
        await button.click()
        // 先等本轮决定被处理，再等对照稿重现，避免读取点击前的列表。
        await expect.poll(() => originalDialog.evaluate(element => element.isConnected)).toBe(false)
        if (action === 'restore') await expect(dialog.getByTestId('recovery-draft')).toHaveCount(1)
        await expect(dialog.getByTestId('recovery-restore-retired-control')).toBeVisible()
      }
      await expectStructure(writer, 3, 2)
      const after = await drafts(reader)
      expect(after, '甲页仍在编辑，不能消费甲的原草稿').toContainEqual(expect.objectContaining({
        draftId: record.draftId,
        windowSessionId: record.windowSessionId, revision: record.revision, ket: record.ket,
      }))
      expect(after).toContainEqual(control)
      if (offered && action === 'restore') {
        const copies = after.filter(draft => draft.draftId !== record.draftId && draft.draftId !== control.draftId)
        expect(copies).toHaveLength(1)
        expect(copies[0].ket).toBe(record.ket)
        expect(copies[0].windowSessionId).not.toBe(record.windowSessionId)
      }
      expect(after.find(({ draftId }) => draftId === record.draftId)).toHaveProperty('lockedSessionId', null)
    }, 'denied')
  })
}

for (const state of ['absent', 'pending'] as const) {
  test(`F-093 写入方会话锁 ${state} 时另一页不能放弃该草稿`, async ({}, info) => {
    await withPages(info, async (context, writer, record, url) => {
      const lockName = lockPrefix + record.windowSessionId
      if (state === 'absent') expect(await writer.evaluate(() => navigator.locks === undefined)).toBe(true)
      else await expect(writer.locator('html')).toHaveAttribute('data-lock-pending', lockName)
      await writeDraft(writer, { ...record, draftId: 'writer-companion', windowSessionId: 'writer-companion-session' })
      const reader = await context.newPage()
      await reader.goto(url)
      const dialog = recovery(reader)
      const discard = dialog.getByTestId(`recovery-discard-${record.draftId}`)
      await expect(discard).toBeVisible()
      expect(await reader.evaluate(async (name) =>
        (await navigator.locks.query()).held?.every((lock) => lock.name !== name), lockName)).toBe(true)

      const previousDialog = await dialog.evaluateHandle(element => element)
      await discard.click()
      await expect.poll(() => previousDialog.evaluate(element => element.isConnected)).toBe(false)
      await expect(dialog.getByTestId('recovery-restore-writer-companion')).toBeVisible()
      await expectStructure(writer, 3, 2)
      expect(await drafts(reader)).toContainEqual(expect.objectContaining({
        draftId: record.draftId, windowSessionId: record.windowSessionId, revision: record.revision, ket: record.ket,
      }))
      expect(record).toHaveProperty('lockedSessionId', null)
    }, state)
  })
}

test('F-093 恢复页等待会话锁时先保护落盘的副本，另一页不能放弃它', async ({}, info) => {
  await withPages(info, async (context, writer, record, url) => {
    await writer.close()
    const reader = await context.newPage()
    await reader.addInitScript(({ prefix, sourceLock }) => {
      const locks = navigator.locks
      const request = locks.request.bind(locks)
      Object.defineProperty(locks, 'request', {
        value(name: string, ...args: unknown[]) {
          if (name === sourceLock || !name.startsWith(prefix)) return Reflect.apply(request, locks, [name, ...args])
          document.documentElement?.setAttribute('data-copy-lock-pending', name)
          return new Promise(() => undefined)
        },
      })
    }, { prefix: lockPrefix, sourceLock: lockPrefix + record.windowSessionId })
    await reader.goto(url)
    await recovery(reader).getByTestId(`recovery-restore-${record.draftId}`).click()
    await expect(reader.locator('html')).toHaveAttribute('data-copy-lock-pending', /^moldesign:autosave:/)
    const findCopy = async () => (await drafts(reader)).find(({ draftId }) => draftId !== record.draftId)
    await expect.poll(findCopy, { timeout: 15_000 }).toEqual(expect.objectContaining({ ket: record.ket }))
    const copy = await findCopy()
    if (!copy) throw new Error('未读到恢复副本')
    expect(copy.windowSessionId).not.toBe(record.windowSessionId)
    await writeDraft(reader, { ...copy, draftId: 'copy-companion', windowSessionId: 'copy-companion-session' })

    const other = await context.newPage()
    await other.goto(url)
    const dialog = recovery(other)
    const previousDialog = await dialog.evaluateHandle(element => element)
    await dialog.getByTestId(`recovery-discard-${copy.draftId}`).click()
    await expect.poll(() => previousDialog.evaluate(element => element.isConnected)).toBe(false)
    await expect(dialog.getByTestId('recovery-restore-copy-companion')).toBeVisible()
    expect(await drafts(other)).toContainEqual(expect.objectContaining({
      draftId: copy.draftId, windowSessionId: copy.windowSessionId, revision: copy.revision, ket: copy.ket, lockedSessionId: null,
    }))
  })
})

test('F-093 新版明确未持锁的草稿与已崩溃稿混合时，原件仍可恢复', async ({}, info) => {
  await withPages(info, async (context, writer, record, url) => {
    const older: DraftWithLockMarker = {
      version: 1, draftId: 'old-tab-draft', windowSessionId: 'writing-without-lock', lockedSessionId: null,
      savedAt: '2026-01-01T00:00:00.000Z', revision: 5, documentName: '新版未持锁草稿',
      documentId: null, created: null, source: null, recoverySource: null, ket: record.ket,
      styling: { mol: 'mol0', atoms: {}, bonds: {} }, highlights: [], brackets: [],
      style: { showStereoFlags: false }, pluginData: [],
    }
    await writeDraft(writer, older)
    const reader = await context.newPage()
    await reader.goto(url)
    const dialog = recovery(reader)
    const oldRestore = dialog.getByTestId('recovery-restore-old-tab-draft')
    const crashedRestore = dialog.getByTestId(`recovery-restore-${record.draftId}`)
    await expect(oldRestore).toBeVisible()
    await expect(crashedRestore).toHaveCount(0)
    const sourceLock = lockPrefix + record.windowSessionId
    const isSourceHeld = () => reader.evaluate(async (name) =>
      (await navigator.locks.query()).held?.some((lock) => lock.name === name), sourceLock)
    expect(await isSourceHeld()).toBe(true)
    const cdp = await context.newCDPSession(writer)
    const crashed = writer.waitForEvent('crash')
    void cdp.send('Page.crash').catch(() => undefined)
    await crashed
    await writer.close()
    await expect.poll(isSourceHeld).toBe(false)
    await reader.evaluate(({ name, sessionId }) => new Promise<void>((resolve, reject) => {
      const open = indexedDB.open(name, 2)
      open.onerror = () => reject(open.error)
      open.onsuccess = () => {
        const database = open.result
        const transaction = database.transaction('sessions', 'readwrite')
        transaction.objectStore('sessions').put({ windowSessionId: sessionId, heartbeatAt: Date.now() })
        transaction.oncomplete = () => { database.close(); resolve() }
        transaction.onabort = () => { database.close(); reject(transaction.error) }
      }
    }), { name: databaseName, sessionId: record.windowSessionId })
    await reader.reload()
    await expect(crashedRestore).toBeVisible()
    await expect(oldRestore).toBeVisible()

    const previousDialog = await dialog.evaluateHandle(element => element)
    await dialog.getByTestId('recovery-discard-old-tab-draft').click()
    await expect.poll(() => previousDialog.evaluate(element => element.isConnected)).toBe(false)
    await expect(crashedRestore).toBeVisible()
    expect(await drafts(reader)).toContainEqual(older)

    await reader.reload()
    await expect(oldRestore).toBeVisible()
    await expect(crashedRestore).toBeVisible()
    await dialog.getByTestId('recovery-discard-all').click()
    await expect.poll(() => drafts(reader)).toEqual([older])
    await reader.reload()
    await expect(oldRestore).toBeVisible()
    await oldRestore.click()
    await expect(dialog).toBeHidden()
    await expect.poll(() => drafts(reader)).toEqual(expect.arrayContaining([
      older, expect.objectContaining({ draftId: expect.not.stringMatching(older.draftId), ket: older.ket }),
    ]))
  })
})

test('F-093 核对后且删除事务前提交的新修订不能被旧决定删除', async ({}, info) => {
  await withPages(info, async (context, writer, record, url) => {
    await writer.close()
    const reader = await context.newPage()
    await reader.goto(url)
    const dialog = recovery(reader)
    const discard = dialog.getByTestId(`recovery-discard-${record.draftId}`)
    await expect(discard).toBeVisible()
    const newer = { ...record, revision: record.revision + 1, savedAt: new Date().toISOString(), documentName: '事务边界的新版本' }
    const inserted = await queueWriteBeforeDraftCleanup(reader, newer)

    await discard.click()
    await expect.poll(() => inserted.evaluate(({ written }) => written)).toBe(true)
    await expect(dialog.getByText(newer.documentName, { exact: true })).toBeVisible()
    expect(await drafts(reader)).toEqual([newer])
  })
})

test('F-093 草稿持锁标记异常或继承自原会话时，原件不可删除', async ({}, info) => {
  await withPages(info, async (context, writer, record, url) => {
    const source: DraftWithLockMarker = { ...record, lockedSessionId: record.windowSessionId }
    const oldCopy = { ...source, draftId: 'inherited-marker', windowSessionId: 'older-copy-session' }
    const unlocked: DraftWithLockMarker = { ...record, draftId: 'null-marker', windowSessionId: 'null-marker-session', lockedSessionId: null }
    const fixtures: DraftWithLockMarker[] = [
      oldCopy,
      unlocked,
      { ...source, draftId: 'present-undefined', windowSessionId: 'undefined-session', lockedSessionId: undefined },
      { ...source, draftId: 'blank-marker', windowSessionId: 'blank-marker-session', lockedSessionId: '' },
      { ...source, draftId: 'non-string-marker', windowSessionId: 'non-string-marker-session', lockedSessionId: true },
      { ...source, draftId: 'two-empty-ids', windowSessionId: '', lockedSessionId: '' },
    ]
    const control = { ...unlocked, draftId: 'marker-companion', windowSessionId: 'marker-companion-session' }
    for (const draft of [...fixtures, control]) await writeDraft(writer, draft)
    const reader = await context.newPage()
    await reader.goto(url)
    const dialog = recovery(reader)
    const controlAction = dialog.getByTestId(`recovery-restore-${control.draftId}`)
    for (const candidate of fixtures) {
      const discard = dialog.getByTestId(`recovery-discard-${candidate.draftId}`)
      await expect(discard).toBeVisible()
      const previousDialog = await dialog.evaluateHandle(element => element)
      await discard.click()
      await expect.poll(() => previousDialog.evaluate(element => element.isConnected)).toBe(false)
      await expect(controlAction).toBeVisible()
      expect.soft(await drafts(reader), `处置完成后须保留 ${candidate.draftId}`).toContainEqual(candidate)
    }
  })
})

test('F-093 核对后且删除事务前仅草稿持锁标记变化也须保留原稿', async ({}, info) => {
  await withPages(info, async (context, writer, record, url) => {
    const selected: DraftWithLockMarker = { ...record, draftId: 'marker-race', lockedSessionId: record.windowSessionId }
    await writeDraft(writer, selected)
    await writer.close()
    const reader = await context.newPage()
    await reader.goto(url)
    const dialog = recovery(reader)
    const discard = dialog.getByTestId(`recovery-discard-${selected.draftId}`)
    await expect(discard).toBeVisible()
    expect(await drafts(reader)).toContainEqual(selected)
    const newer: DraftWithLockMarker = { ...selected, lockedSessionId: 'different-ownership-evidence' }
    const inserted = await queueWriteBeforeDraftCleanup(reader, newer)
    const previousDialog = await dialog.evaluateHandle(element => element)
    await discard.click()
    await expect.poll(() => inserted.evaluate(({ written }) => written)).toBe(true)
    await expect.poll(() => previousDialog.evaluate(element => element.isConnected)).toBe(false)
    await expect(dialog.getByTestId(`recovery-restore-${record.draftId}`)).toBeVisible()
    expect(await drafts(reader), '删除事务须重读持锁标记，即使修订、保存时间和会话 ID 未变').toContainEqual(newer)
  })
})

test('F-093 历史读法缺字段时仍按原条件放弃和清理恢复来源', async ({}, info) => {
  await withPages(info, async (context, writer, record, url) => {
    const discarded: DraftWithLockMarker = { ...record, draftId: 'old-discard', windowSessionId: 'old-discard-session' }
    delete discarded.lockedSessionId
    const restored = { ...discarded, draftId: 'old-restore', windowSessionId: 'old-restore-session' }
    await writeDraft(writer, discarded)
    await writeDraft(writer, restored)
    const reader = await context.newPage()
    await reader.goto(url)
    const dialog = recovery(reader)
    await dialog.getByTestId('recovery-discard-old-discard').click()
    await expect(dialog.getByTestId('recovery-restore-old-restore')).toBeVisible()
    await expect.poll(async () => (await drafts(reader)).some(({ draftId }) => draftId === discarded.draftId)).toBe(false)
    await dialog.getByTestId('recovery-restore-old-restore').click()
    await expect.poll(async () => (await drafts(reader)).some(({ draftId }) => draftId === restored.draftId)).toBe(false)
    await expect(dialog).toBeHidden()
    const after = await drafts(reader)
    expect(after).toContainEqual(expect.objectContaining({
      draftId: expect.not.stringMatching(`^${record.draftId}$|^${restored.draftId}$`), ket: restored.ket,
    }))
  })
})

test('F-093 历史读法查不到锁时复制缺字段稿并保留原件', async ({}, info) => {
  await withPages(info, async (context, writer, record, url) => {
    const older: DraftWithLockMarker = { ...record, draftId: 'old-unknown', windowSessionId: 'old-unknown-session' }
    delete older.lockedSessionId
    await writeDraft(writer, older)
    await writer.close()
    const reader = await context.newPage()
    await reader.addInitScript(() => Object.defineProperty(navigator, 'locks', { value: undefined }))
    await reader.goto(url)
    const dialog = recovery(reader)
    const before = await dialog.evaluateHandle(element => element)
    await dialog.getByTestId('recovery-discard-old-unknown').click()
    await expect.poll(() => before.evaluate(element => element.isConnected)).toBe(false)
    await expect(dialog.getByTestId('recovery-restore-old-unknown')).toBeVisible()
    expect(await drafts(reader)).toContainEqual(older)
    await dialog.getByTestId('recovery-restore-old-unknown').click()
    await expect.poll(() => drafts(reader)).toEqual(expect.arrayContaining([
      older, expect.objectContaining({ draftId: expect.not.stringMatching(`^${record.draftId}$|^${older.draftId}$`), ket: older.ket }),
    ]))
  })
})

test('F-093 混批删除前仅不可删除项的标记变化，仍须保留同批其他原稿', async ({}, info) => {
  await withPages(info, async (context, writer, record, url) => {
    const unknown: DraftWithLockMarker = { ...record, draftId: 'mixed-unknown', windowSessionId: 'unknown-session', lockedSessionId: null }
    const historical: DraftWithLockMarker = { ...record, draftId: 'mixed-old', windowSessionId: 'historical-session' }
    delete historical.lockedSessionId
    await writeDraft(writer, unknown)
    await writeDraft(writer, historical)
    await writer.close()
    const reader = await context.newPage()
    await reader.goto(url)
    const dialog = recovery(reader)
    await expect(dialog.getByTestId('recovery-draft')).toHaveCount(3)
    const updated = { ...unknown, lockedSessionId: 'marker-from-other-session' }
    const inserted = await queueWriteBeforeDraftCleanup(reader, updated)
    const before = await dialog.evaluateHandle(element => element)
    await dialog.getByTestId('recovery-discard-all').click()
    await expect.poll(() => inserted.evaluate(({ written }) => written)).toBe(true)
    await expect.poll(() => before.evaluate(element => element.isConnected)).toBe(false)
    await expect(dialog.getByTestId('recovery-draft')).toHaveCount(3)
    const after = await drafts(reader)
    expect(after).toContainEqual(updated)
    expect(after).toContainEqual(historical)
    expect(after).toContainEqual(expect.objectContaining({ draftId: record.draftId, ket: record.ket }))

    await dialog.getByTestId('recovery-discard-all').click()
    await expect.poll(() => drafts(reader)).toEqual([updated])
  })
})

test('F-093 恢复列表尚未处理完时，另一页面也不能列出本窗已落盘的副本', async ({}, info) => {
  await withPages(info, async (context, writer, record, url) => {
    const companion = { ...record, draftId: 'pending-recovery', windowSessionId: 'retired-companion', documentName: '等待处理的对照' }
    await writeDraft(writer, companion)
    await writer.close()
    const reader = await context.newPage()
    await reader.goto(url)
    const dialog = recovery(reader)
    await dialog.getByTestId(`recovery-restore-${record.draftId}`).click()
    await expect(dialog.getByTestId('recovery-draft')).toHaveCount(1)
    await expect(dialog.getByTestId('recovery-restore-pending-recovery')).toBeVisible()
    const copy = (await drafts(reader)).find(({ draftId }) => draftId !== companion.draftId)
    expect(copy).toEqual(expect.objectContaining({ ket: record.ket, draftId: expect.not.stringMatching(record.draftId) }))
    expect(copy).toHaveProperty('lockedSessionId', copy?.windowSessionId)
    const copyLock = lockPrefix + copy!.windowSessionId
    const another = await context.newPage()
    await another.goto(url)
    const otherDialog = recovery(another)
    await expect(otherDialog.getByTestId('recovery-restore-pending-recovery')).toBeVisible()
    await expect(otherDialog.getByTestId('recovery-draft')).toHaveCount(1)
    const held = () => another.evaluate(async (name) => (await navigator.locks.query()).held?.some((lock) => lock.name === name), copyLock)
    expect(await held()).toBe(true)
    await dialog.getByTestId('recovery-later').click()
    await expect(dialog).toBeHidden()
    expect(await held()).toBe(true)
  })
})
