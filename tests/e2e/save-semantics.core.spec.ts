import { readFile, stat, writeFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { unzipSync } from 'fflate'
import { closeApps, expectStructure, isBrowser, launchApp, mockSaveDialog, saveThroughToolbar } from './helpers'

test.afterEach(closeApps)

async function fileMenu(page: Page, command: RegExp) {
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: '文件' }).click()
  await page.locator('.menu-command-list').getByRole('button', { name: command }).click()
}

test('另存为 MOL 写出副本后，原文档标题与未保存标记不变', async () => {
  const { app, page } = await launchApp()
  const nativePath = test.info().outputPath('a.mold')
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  if (app) await mockSaveDialog(app, nativePath, 'mold')
  const nativeDownload = app ? undefined : page.waitForEvent('download')
  await saveThroughToolbar(page)
  if (nativeDownload) {
    await page.getByRole('dialog', { name: '保存文件' }).locator('input[name="filename"]').fill('a.mold')
    await page.getByRole('dialog', { name: '保存文件' }).getByRole('button', { name: '下载', exact: true }).click()
    expect((await nativeDownload).suggestedFilename()).toBe('a.mold')
  }
  await expect(page).toHaveTitle(app ? 'a.mold - 分子设计（MolDesign）' : '*未命名 - 分子设计（MolDesign）')

  await page.getByTestId('mold-atom-C').click()
  await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').click({ position: { x: 350, y: 350 } })
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(4)
  const originalTitle = app ? '*a.mold - 分子设计（MolDesign）' : '*未命名 - 分子设计（MolDesign）'
  await expect(page).toHaveTitle(originalTitle)

  const copyPath = test.info().outputPath('copy.mol')
  const expectCopyNotice = () => expect(page.getByRole('alert')).toContainText('当前窗口仍是原文档')
  if (app) await mockSaveDialog(app, copyPath, 'mol')
  await fileMenu(page, /^另存为/)
  if (app) {
    await Promise.all([
      expectCopyNotice(),
      expect.poll(() => readFile(copyPath, 'utf8').catch(() => '')).toContain('V3000'),
    ])
  } else {
    const dialog = page.getByRole('dialog', { name: '保存文件' })
    const formats = dialog.locator('select')
    const first = formats.locator('option').first()
    await expect(first).toHaveText(/^分子设计文档/)
    await expect(formats.locator('option:checked')).toHaveText(/^分子设计文档/)
    await expect(dialog.locator('input[name="filename"]')).toHaveValue('未命名.mold')
    const molFormat = formats.locator('option').filter({ hasText: /^MOL V3000/ })
    await formats.selectOption((await molFormat.getAttribute('value'))!)
    await dialog.locator('input[name="filename"]').fill('copy.mol')
    // 提示只显示四秒，浏览器完成下载并交出本地路径可能更晚。
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      expectCopyNotice(),
      dialog.getByRole('button', { name: '下载', exact: true }).click(),
    ])
    expect(download.suggestedFilename()).toBe('copy.mol')
    expect(await readFile((await download.path())!, 'utf8')).toContain('V3000')
  }
  await expect(page).toHaveTitle(originalTitle)
})

test('有损写回 MOL 提供三选一，取消时不写入', async () => {
  const { app, page } = await launchApp()
  const path = test.info().outputPath('source.mol')
  const mol = await page.evaluate(async () => {
    await window.ketcher!.setMolecule('CCO')
    return window.ketcher!.getMolfile('v2000')
  })
  await writeFile(path, mol, 'utf8')
  if (app) {
    await app.evaluate(({ dialog }, source) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [source] })
    }, path)
    await fileMenu(page, /^打开(?:\s|$)/)
  } else {
    const chooser = page.waitForEvent('filechooser')
    await fileMenu(page, /^打开(?:\s|$)/)
    await (await chooser).setFiles(path)
  }
  await expect(page.getByRole('tab')).toHaveCount(2)
  await expect(page.getByTestId('unsaved-discard')).toHaveCount(0)
  await expect(page).toHaveTitle('source.mol - 分子设计（MolDesign）')

  const canvas = page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas')
  await page.locator('.left-tool-panel').getByTestId('mold-bracket-square').click()
  const bounds = await canvas.boundingBox()
  if (!bounds) throw new Error('画布不可见')
  await page.mouse.move(bounds.x + 300, bounds.y + 200)
  await page.mouse.down()
  await page.mouse.move(bounds.x + 380, bounds.y + 300, { steps: 5 })
  await page.mouse.up()
  await expect(page.locator('[data-bracket-id]')).toBeVisible()
  const dirtyTitle = '*source.mol - 分子设计（MolDesign）'
  await expect(page).toHaveTitle(dirtyTitle)
  const before = await stat(path)
  const downloads: string[] = []
  page.on('download', (download) => downloads.push(download.suggestedFilename()))

  if (app) await saveThroughToolbar(page)
  else await page.keyboard.press('Control+s')
  const choice = page.getByTestId('confirm-dialog')
  await expect(choice).toBeVisible()
  await expect(choice).toContainText('括号')
  await expect(choice.getByRole('button')).toHaveCount(3)
  await expect(choice.getByTestId('confirm-choice-mold')).toHaveText('另存为分子设计文档（推荐）')
  await expect(choice.getByTestId('confirm-choice-write')).toHaveText(app ? /^仍写回 MOL V2000/ : '下载 MOL V2000（.mol） 副本')
  await choice.getByTestId('confirm-choice-cancel').click()

  await expect(choice).toHaveCount(0)
  await expect(page).toHaveTitle(dirtyTitle)
  expect((await stat(path)).mtimeMs).toBe(before.mtimeMs)
  expect(await readFile(path, 'utf8')).toBe(mol)
  expect(downloads).toEqual([])
})

interface SavedDraft {
  draftId: string
  revision: number
  ket: string
}

async function readSavedDrafts(page: Page): Promise<SavedDraft[]> {
  return page.evaluate(() => new Promise<SavedDraft[]>((resolve, reject) => {
    const open = indexedDB.open('moldesign-recovery', 2)
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const transaction = db.transaction('tab-drafts', 'readonly')
      const records = transaction.objectStore('tab-drafts').getAll()
      transaction.oncomplete = () => { db.close(); resolve(records.result as SavedDraft[]) }
      transaction.onabort = () => { db.close(); reject(transaction.error) }
    }
  }))
}

for (const action of ['保存', '另存为', '保存全部并关闭', '关闭时保存', '取消下载'] as const) {
  test(`F-090 Web ${action}保留原工作稿与恢复草稿`, async ({}, info) => {
    test.skip(!isBrowser(), '下载及恢复稿断言仅验证 Web')
    const { page } = await launchApp()
    const sourceTitle = '*未命名 - 分子设计（MolDesign）'
    const downloads: string[] = []
    page.on('download', (download) => downloads.push(download.suggestedFilename()))
    await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
    await page.getByTestId('mold-atom-C').click()
    await page.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').click({ position: { x: 350, y: 350 } })
    await expectStructure(page, 4, 2)
    await expect(page).toHaveTitle(sourceTitle)
    const tab = await page.getByRole('tab', { selected: true }).getAttribute('data-testid')
    await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    await expect.poll(() => readSavedDrafts(page), { timeout: 15_000 }).toHaveLength(1)
    const [before] = await readSavedDrafts(page)

    if (action === '另存为') {
      await fileMenu(page, /^另存为/)
    } else if (action === '关闭时保存') {
      await page.locator('.document-tab.active .document-tab-close').click()
      await page.getByTestId('unsaved-save').click()
    } else if (action === '保存全部并关闭') {
      await page.getByRole('button', { name: '≡ 菜单' }).click()
      await page.locator('.menu-primary').getByRole('button', { name: /^窗口/ }).click()
      await page.locator('.menu-command-list').getByRole('button', { name: '保存全部并关闭', exact: true }).click()
      await page.getByTestId('unsaved-save').click()
    } else {
      await saveThroughToolbar(page)
    }
    const dialog = page.getByRole('dialog', { name: '保存文件' })
    const filename = 'browser-copy.mold'
    if (action === '取消下载') {
      await dialog.getByRole('button', { name: '取消', exact: true }).click()
    } else {
      await dialog.locator('input[name="filename"]').fill(filename)
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        dialog.getByRole('button', { name: '下载', exact: true }).click(),
      ])
      const target = info.outputPath(filename)
      await download.saveAs(target)
      expect(await download.failure()).toBeNull()
      const members = unzipSync(await readFile(target))
      expect(members['structure.mol']).toBeDefined()
      expect(download.suggestedFilename()).toBe(filename)
    }
    expect(page.isClosed()).toBe(false)
    await expect(dialog).toHaveCount(0)
    const after = await readSavedDrafts(page)
    const kept = after.find(({ draftId }) => draftId === before.draftId)
    const active = await page.getByRole('tab', { selected: true }).getAttribute('data-testid')
    const blocksLeave = await page.evaluate(() => {
      const event = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(event)
      return event.defaultPrevented
    })
    await info.attach('download-state.json', {
      body: JSON.stringify({ action, downloads, before, after, active, tab, title: await page.title(), blocksLeave }, null, 2),
      contentType: 'application/json',
    })
    expect(downloads).toEqual(action === '取消下载' ? [] : [filename])
    expect.soft(active, '原工作稿仍打开').toBe(tab)
    expect.soft(await page.title(), '不改绑、不清星号').toBe(sourceTitle)
    expect.soft(blocksLeave, '浏览器离页保护仍生效').toBe(true)
    expect.soft(kept?.revision, '原恢复稿修订未变').toBe(before.revision)
    expect.soft(kept?.ket, '原恢复稿结构未变').toBe(before.ket)
    await expectStructure(page, 4, 2)
  })
}
