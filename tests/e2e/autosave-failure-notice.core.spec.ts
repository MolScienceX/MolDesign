import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { closeApps, expectStructure, isBrowser, launchApp, selectEnglishForNextLaunch, waitForTabEditor } from './helpers'

test.beforeEach(() => {
  test.skip(!isBrowser(), '只在隔离 Web 验证草稿失败提示；桌面与系统挂起另列未验')
})

test.afterEach(closeApps)

const HINT = {
  zh: '草稿未保存，将自动重试',
  en: 'Draft not saved. Retrying automatically.',
} as const

interface DraftSnapshot {
  draftId: string
  revision: number
  ket: string
  documentName: string
  savedAt: string
}

interface GateState {
  fail: Record<string, boolean>
  abort: Record<string, boolean>
  attempts: { draftId: string; revision: number; failed: boolean }[]
  blocked: { draftId: string; revision: number }[]
  transactions: { draftId: string; revision: number; event: 'request-success' | 'abort' | 'complete' }[]
}

function readDrafts(page: Page): Promise<DraftSnapshot[]> {
  return page.evaluate(() => new Promise<DraftSnapshot[]>((resolve, reject) => {
    const open = indexedDB.open('moldesign-recovery', 2)
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const transaction = db.transaction('tab-drafts', 'readonly')
      const request = transaction.objectStore('tab-drafts').getAll()
      transaction.oncomplete = () => { db.close(); resolve(request.result as DraftSnapshot[]) }
      transaction.onabort = () => { db.close(); reject(transaction.error) }
    }
  }))
}

async function flushDraft(page: Page): Promise<void> {
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
}

async function installGate(page: Page): Promise<void> {
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.put
    const state: GateState = { fail: {}, abort: {}, attempts: [], blocked: [], transactions: [] }
    ;(window as unknown as { __draftFailureGate: GateState }).__draftFailureGate = state
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
      if (this.name === 'tab-drafts' && value && typeof value === 'object') {
        const record = value as { draftId?: unknown; revision?: unknown }
        if (typeof record.draftId === 'string' && typeof record.revision === 'number') {
          const failed = state.fail[record.draftId] === true
          state.attempts.push({ draftId: record.draftId, revision: record.revision, failed })
          if (failed) {
            state.blocked.push({ draftId: record.draftId, revision: record.revision })
            throw new DOMException('injected real draft write failure', 'QuotaExceededError')
          }
          const { draftId, revision } = record
          const transaction = this.transaction
          const abortAfterRequest = state.abort[draftId] === true
          const request = Reflect.apply(original, this, key === undefined ? [value] : [value, key]) as IDBRequest
          request.addEventListener('success', () => {
            state.transactions.push({ draftId, revision, event: 'request-success' })
            if (abortAfterRequest) transaction.abort()
          }, { once: true })
          transaction.addEventListener('abort', () => {
            state.transactions.push({ draftId, revision, event: 'abort' })
          }, { once: true })
          transaction.addEventListener('complete', () => {
            state.transactions.push({ draftId, revision, event: 'complete' })
          }, { once: true })
          return request
        }
      }
      return Reflect.apply(original, this, key === undefined ? [value] : [value, key])
    }
  })
}

async function gate(page: Page): Promise<GateState> {
  return page.evaluate(() => (window as unknown as { __draftFailureGate: GateState }).__draftFailureGate)
}

async function setFail(page: Page, draftId: string, fail: boolean): Promise<void> {
  await page.evaluate(({ draftId, fail }) => {
    ;(window as unknown as { __draftFailureGate: GateState }).__draftFailureGate.fail[draftId] = fail
  }, { draftId, fail })
}

async function setAbortAfterRequest(page: Page, draftId: string, abort: boolean): Promise<void> {
  await page.evaluate(({ draftId, abort }) => {
    const state = (window as unknown as { __draftFailureGate: GateState }).__draftFailureGate
    state.abort[draftId] = abort
    state.fail[draftId] = false
  }, { draftId, abort })
}

async function failedAttempts(page: Page, draftId: string): Promise<number> {
  return (await gate(page)).attempts.filter((attempt) => attempt.draftId === draftId && attempt.failed).length
}

async function prepareTwoDrafts(page: Page): Promise<{ A: DraftSnapshot; B: DraftSnapshot }> {
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await expectStructure(page, 3, 2)
  await flushDraft(page)
  await expect.poll(() => readDrafts(page), { timeout: 15_000 }).toHaveLength(1)
  const draftA = (await readDrafts(page))[0]

  await page.getByTestId('new-document-tab').click()
  await waitForTabEditor(page, page.locator('.document-tab').nth(1))
  await page.evaluate(() => window.ketcher!.setMolecule('C1CC1'))
  await expectStructure(page, 3, 3)
  await flushDraft(page)
  await expect.poll(async () => {
    const drafts = await readDrafts(page)
    return drafts.length === 2 && drafts.some(({ draftId }) => draftId === draftA.draftId)
  }, { timeout: 15_000 }).toBe(true)
  const drafts = await readDrafts(page)
  const draftB = drafts.find(({ draftId }) => draftId !== draftA.draftId)!
  expect(await page.getByTestId('draft-save-warning').count(), '两稿正常写成功时不显示失败提示').toBe(0)
  return { A: draftA, B: draftB }
}

async function switchTab(page: Page, index: number): Promise<void> {
  await page.locator('.document-tab').nth(index).locator('.document-tab-name').click()
  await waitForTabEditor(page, page.locator('.document-tab').nth(index))
}

async function screenshot(page: Page, info: TestInfo, name: string): Promise<void> {
  await page.screenshot({ path: info.outputPath(`${name}.png`) })
}

test('A 连续失败只留一条非阻塞提示；B 再失败各一条；只补存 A 只清 A，恢复 B 清空，新失败再出现', async ({}, info) => {
  test.setTimeout(180_000)
  const { page } = await launchApp()
  const { A: draftA, B: draftB } = await prepareTwoDrafts(page)
  await installGate(page)
  const tabA = page.locator('.document-tab').nth(0)
  const tabB = page.locator('.document-tab').nth(1)
  const warningA = tabA.getByTestId('draft-save-warning')
  const warningB = tabB.getByTestId('draft-save-warning')

  await switchTab(page, 0)
  await setFail(page, draftA.draftId, true)
  await page.evaluate(() => window.ketcher!.setMolecule('CCCO'))
  await expectStructure(page, 4, 3)
  await flushDraft(page)
  await expect.poll(() => failedAttempts(page, draftA.draftId), { timeout: 15_000 }).toBeGreaterThanOrEqual(1)
  await expect(warningA, '实际写失败后 A 标签出现提示').toHaveCount(1, { timeout: 5_000 })
  await expect(warningA).toHaveText(HINT.zh)
  await expect(warningA).toHaveAttribute('role', 'status')
  await expect(page.getByTestId('toast'), '草稿失败不占通用 Toast，不挤掉 02 动作或别的稿').toHaveCount(0)
  await expect(page.getByRole('dialog'), '失败提示不弹窗、不阻断操作').toHaveCount(0)
  await screenshot(page, info, '01-a-warning')

  // 同稿继续失败并重试：提示仍只有一条，编辑仍能改动画布。
  await expect.poll(() => failedAttempts(page, draftA.draftId), { timeout: 10_000 }).toBeGreaterThanOrEqual(3)
  await expect(warningA).toHaveCount(1)
  await page.evaluate(() => window.ketcher!.setMolecule('CCCCC'))
  await expectStructure(page, 5, 4)
  await flushDraft(page)
  await expect.poll(() => failedAttempts(page, draftA.draftId), { timeout: 10_000 }).toBeGreaterThanOrEqual(4)
  await expect(warningA).toHaveCount(1)
  await expect(warningA).toHaveText(HINT.zh)

  // 切到 B：A 的失败提示仍保留，切页不被拦。
  await switchTab(page, 1)
  await expect(warningA).toHaveCount(1)
  await expect(warningB).toHaveCount(0)
  await setFail(page, draftB.draftId, true)
  await page.evaluate(() => window.ketcher!.setMolecule('C1CCC1'))
  await expectStructure(page, 4, 4)
  await flushDraft(page)
  await expect.poll(() => failedAttempts(page, draftB.draftId), { timeout: 15_000 }).toBeGreaterThanOrEqual(1)
  await expect(page.getByTestId('draft-save-warning'), 'A/B 各自保留一条').toHaveCount(2, { timeout: 5_000 })
  await expect(warningA).toHaveText(HINT.zh)
  await expect(warningB).toHaveText(HINT.zh)
  await expect(page.getByTestId('toast')).toHaveCount(0)
  await screenshot(page, info, '02-a-and-b-warnings')

  const beforeRecovery = await readDrafts(page)
  // A 的真实 put 请求已成功，但该事务中止；B 仍走原写入失败路径。
  await setAbortAfterRequest(page, draftA.draftId, true)
  await expect.poll(async () => (await gate(page)).transactions.some(({ draftId, event }) =>
    draftId === draftA.draftId && event === 'abort'), { timeout: 15_000 }).toBe(true)
  const rolledBack = (await gate(page)).transactions.filter(({ draftId }) => draftId === draftA.draftId)
  const abortedAttempt = rolledBack.find(({ event }) => event === 'abort')!
  expect(abortedAttempt.revision).toBeGreaterThan(draftA.revision)
  expect(rolledBack.slice(0, 2)).toEqual([
    { ...abortedAttempt, event: 'request-success' },
    abortedAttempt,
  ])
  expect(rolledBack.some(({ event }) => event === 'complete')).toBe(false)
  const afterAbort = await readDrafts(page)
  expect(afterAbort, '两稿与中止测试前从 IndexedDB 读出的存储完全相同').toEqual(beforeRecovery)
  expect(afterAbort.find(({ draftId }) => draftId === draftA.draftId), 'A 仍是旧修订和结构').toMatchObject({
    revision: draftA.revision,
    ket: draftA.ket,
  })
  expect(afterAbort.find(({ draftId }) => draftId === draftB.draftId), 'B 仍是旧修订和结构').toMatchObject({
    revision: draftB.revision,
    ket: draftB.ket,
  })
  await expect(warningA, 'A 请求成功但事务中止，A 提示仍在').toHaveCount(1)
  await expect(warningB, 'A 事务中止不影响 B 提示').toHaveCount(1)
  await screenshot(page, info, '02b-both-warnings-after-abort')

  // 允许 A 的待存快照提交，B 继续失败并保留提示。
  await setAbortAfterRequest(page, draftA.draftId, false)
  await expect.poll(async () => (await gate(page)).transactions.some(({ draftId, event, revision }) =>
    draftId === draftA.draftId && event === 'complete' && revision >= abortedAttempt.revision), { timeout: 15_000 }).toBe(true)
  await expect(warningA, 'A 实际补存成功后仅 A 消失').toHaveCount(0, { timeout: 15_000 })
  await expect(warningB, 'B 未恢复，提示必须保留').toHaveCount(1)
  await expect.poll(async () => (await readDrafts(page)).find(({ draftId }) => draftId === draftA.draftId)?.revision ?? 0,
    { timeout: 10_000 }).toBeGreaterThan(draftA.revision)
  const afterA = await readDrafts(page)
  const recoveredA = afterA.find(({ draftId }) => draftId === draftA.draftId)!
  expect(recoveredA.ket).not.toBe(beforeRecovery.find(({ draftId }) => draftId === draftA.draftId)!.ket)
  expect(afterA.find(({ draftId }) => draftId === draftB.draftId), 'B 的旧草稿仍在').toMatchObject({
    revision: draftB.revision,
    ket: draftB.ket,
  })
  await screenshot(page, info, '03-only-b-warning')

  // 再恢复 B：提示全空，两稿实际草稿均为更新后的修订。
  await setFail(page, draftB.draftId, false)
  await expect(page.getByTestId('draft-save-warning'), 'B 也实际补存后无提示').toHaveCount(0, { timeout: 15_000 })
  await expect.poll(async () => (await readDrafts(page)).find(({ draftId }) => draftId === draftB.draftId)?.revision ?? 0,
    { timeout: 10_000 }).toBeGreaterThan(draftB.revision)
  const afterAll = await readDrafts(page)
  expect(afterAll.find(({ draftId }) => draftId === draftA.draftId)?.revision).toBeGreaterThanOrEqual(recoveredA.revision)
  expect(afterAll.find(({ draftId }) => draftId === draftB.draftId)?.ket)
    .not.toBe(beforeRecovery.find(({ draftId }) => draftId === draftB.draftId)!.ket)
  await screenshot(page, info, '04-all-clear')

  // 同稿新的失败可再次出现一次，不因上次清除而永久静默。
  await switchTab(page, 0)
  await setFail(page, draftA.draftId, true)
  await page.evaluate(() => window.ketcher!.setMolecule('CC(=O)O'))
  await expectStructure(page, 4, 3)
  await flushDraft(page)
  await expect(warningA).toHaveCount(1, { timeout: 15_000 })
  await expect(page.getByTestId('draft-save-warning')).toHaveCount(1)
  await expect(warningA).toHaveText(HINT.zh)
  await screenshot(page, info, '05-a-new-failure-again')
  await info.attach('observations.json', {
    body: JSON.stringify({ draftA, draftB, abortedAttempt, recoveredA, beforeRecovery, afterAbort, afterA, afterAll, gate: await gate(page) }, null, 2),
    contentType: 'application/json',
  })
})

test('放弃关闭 A 只移除 A 提示；B 提示与存储保留；重开同名稿不继承旧提示且旧重试不复活', async ({}, info) => {
  test.setTimeout(180_000)
  const { page } = await launchApp()
  const { A: draftA, B: draftB } = await prepareTwoDrafts(page)
  await installGate(page)
  const tabA = page.locator('.document-tab').nth(0)
  const tabB = page.locator('.document-tab').nth(1)

  await switchTab(page, 0)
  await setFail(page, draftA.draftId, true)
  await page.evaluate(() => window.ketcher!.setMolecule('CCCO'))
  await expectStructure(page, 4, 3)
  await flushDraft(page)
  await expect.poll(() => failedAttempts(page, draftA.draftId), { timeout: 15_000 }).toBeGreaterThanOrEqual(1)
  await expect(tabA.getByTestId('draft-save-warning')).toHaveCount(1, { timeout: 15_000 })

  await switchTab(page, 1)
  await setFail(page, draftB.draftId, true)
  await page.evaluate(() => window.ketcher!.setMolecule('C1CCC1'))
  await expectStructure(page, 4, 4)
  await flushDraft(page)
  await expect.poll(() => failedAttempts(page, draftB.draftId), { timeout: 15_000 }).toBeGreaterThanOrEqual(1)
  await expect(page.getByTestId('draft-save-warning')).toHaveCount(2, { timeout: 15_000 })

  await switchTab(page, 0)
  await expect(page.getByTestId('draft-save-warning')).toHaveCount(2)
  const tabBTestId = await tabB.getAttribute('data-testid')
  await tabA.locator('.document-tab-close').click()
  await page.getByTestId('unsaved-discard').click()
  await expect(page.locator('.document-tab')).toHaveCount(1)
  const onlyB = page.locator('.document-tab').first()
  await expect(page.getByTestId('draft-save-warning'), '只移除已离开的 A 提示').toHaveCount(1)
  await expect(onlyB).toHaveAttribute('data-testid', tabBTestId!)
  await expect(onlyB.getByTestId('draft-save-warning')).toHaveText(HINT.zh)
  await expect.poll(async () => (await readDrafts(page)).some(({ draftId }) => draftId === draftA.draftId),
    { timeout: 10_000 }).toBe(false)
  expect((await readDrafts(page)).find(({ draftId }) => draftId === draftB.draftId), 'B 的存储不得因清 A 提示被删改').toMatchObject({
    revision: draftB.revision,
    ket: draftB.ket,
  })

  // 同名新稿是新实例：不继承旧草稿的提示；等待超过自动重试间隔，A 的失效写入不能复活旧提示。
  await page.getByTestId('new-document-tab').click()
  await waitForTabEditor(page, page.locator('.document-tab').nth(1))
  await expect(page.locator('.document-tab')).toHaveCount(2)
  const reopened = page.locator('.document-tab').nth(1)
  await expect(page.getByTestId('draft-save-warning')).toHaveCount(1)
  await expect(reopened.getByTestId('draft-save-warning')).toHaveCount(0)
  await page.waitForTimeout(1_500)
  await expect(page.getByTestId('draft-save-warning'), '旧 A 的在途/重试写不得复活新稿提示').toHaveCount(1)
  await expect(reopened.getByTestId('draft-save-warning')).toHaveCount(0)
  await page.screenshot({ path: info.outputPath('reopen-same-name.png') })
  await info.attach('close-attempt.json', {
    body: JSON.stringify({
      closedDraftId: draftA.draftId,
      remainingDraftId: draftB.draftId,
      remaining: await readDrafts(page),
      gate: await gate(page),
      warnings: await page.getByTestId('draft-save-warning').allInnerTexts(),
    }, null, 2),
    contentType: 'application/json',
  })
})

test('English 草稿写失败：标签显示一条可访问的持久提示，真实补存成功后自动消失', async ({}, info) => {
  test.setTimeout(180_000)
  const { page } = await launchApp()
  await selectEnglishForNextLaunch(page)
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page.getByTestId('editor-status')).toHaveText(/Molecular structure editor ready/, { timeout: 45_000 })

  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await expectStructure(page, 3, 2)
  await flushDraft(page)
  await expect.poll(() => readDrafts(page), { timeout: 15_000 }).toHaveLength(1)
  const baseline = (await readDrafts(page))[0]
  await installGate(page)
  await setFail(page, baseline.draftId, true)
  await page.evaluate(() => window.ketcher!.setMolecule('CCCO'))
  await expectStructure(page, 4, 3)
  await flushDraft(page)
  await expect.poll(() => failedAttempts(page, baseline.draftId), { timeout: 15_000 }).toBeGreaterThanOrEqual(1)
  const tab = page.locator('.document-tab').first()
  const warning = tab.getByTestId('draft-save-warning')
  await expect(warning).toHaveCount(1, { timeout: 15_000 })
  await expect(warning).toHaveText(HINT.en)
  await expect(warning).toHaveAttribute('role', 'status')
  await expect(warning).toHaveAttribute('aria-live', 'polite')
  await expect(page.getByTestId('toast')).toHaveCount(0)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.screenshot({ path: info.outputPath('english-warning.png') })

  await setFail(page, baseline.draftId, false)
  await expect(warning).toHaveCount(0, { timeout: 15_000 })
  await expect.poll(async () => (await readDrafts(page)).find(({ draftId }) => draftId === baseline.draftId)?.revision ?? 0,
    { timeout: 10_000 }).toBeGreaterThan(baseline.revision)
  await expect(page.getByTestId('draft-save-warning')).toHaveCount(0)
  await info.attach('english-observations.json', {
    body: JSON.stringify({ baseline, after: await readDrafts(page), gate: await gate(page) }, null, 2),
    contentType: 'application/json',
  })
})
