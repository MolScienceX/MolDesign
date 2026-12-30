import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { chromium, expect, test, type Page } from '@playwright/test'
import { closeApps, expectStructure, launchApp, saveThroughToolbar } from './helpers'
import { sampleMold } from '../fixtures/pluginMold'
import { parseMoldContainer } from '../../packages/core/src/services/document/mold/moldContainer'
import { requireCurrentMolecule } from '../../packages/core/src/services/document/mold/structureBinding'

test.afterEach(closeApps)

async function fileMenu(page: Page, name: RegExp) {
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: '文件' }).click()
  await page.locator('.menu-command-list').getByRole('button', { name }).click()
}

test('含两个构象的 Windows 文档在 Web 改标题、恢复草稿、改键级后回到 Windows', async () => {
  test.setTimeout(150_000)
  const { page: desktop, app } = await launchApp()
  const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {})
  try {
    const web = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    await web.goto('http://127.0.0.1:5217/')
    await expect(web.getByTestId('editor-status')).toHaveText('分子结构编辑器已就绪', { timeout: 45_000 })
    const ket = await web.evaluate(async () => {
      await window.ketcher!.setMolecule('CO')
      return window.ketcher!.getKet()
    })
    const original = sampleMold(ket)
    const expected = parseMoldContainer(original)
    const nativePath = test.info().outputPath('conformers.mold')
    await writeFile(nativePath, original)
    async function openDesktop(file: string) {
      await app!.evaluate(({ dialog }, filePath) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] })
      }, file)
      await fileMenu(desktop, /^打开(?:\s|$)/)
      await expect(desktop).toHaveTitle(path.basename(file) + ' - 分子设计（MolDesign）')
    }
    await openDesktop(nativePath)
    await saveThroughToolbar(desktop)
    await expect.poll(async () => parseMoldContainer(await readFile(nativePath)).manifest.document.modified)
      .not.toBe(expected.manifest.document.modified)
    const nativeBytes = await readFile(nativePath)
    const chooser = web.waitForEvent('filechooser')
    await web.reload()
    await expect(web.getByTestId('editor-status')).toHaveText('分子结构编辑器已就绪')
    await fileMenu(web, /^打开(?:\s|$)/)
    await (await chooser).setFiles({ name: 'conformers.mold', mimeType: 'application/octet-stream', buffer: nativeBytes })
    await expect(web).toHaveTitle('conformers.mold - 分子设计（MolDesign）')
    await expectStructure(web, 2, 1)
    await web.locator('.bottom-view-bar').getByTestId('mold-text').click()
    await web.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').click({ position: { x: 150, y: 120 } })
    await web.getByTestId('inline-text-editor').fill('构象对照')
    await web.getByTestId('inline-text-editor').press('Enter')
    await expect(web.getByTestId('inline-text-editor')).toHaveCount(0)

    async function saveWebAs(name: string) {
      const downloaded = web.waitForEvent('download')
      await fileMenu(web, /^另存为/)
      const dialog = web.getByRole('dialog', { name: '保存文件' })
      await dialog.locator('input[name="filename"]').fill(name)
      await dialog.getByRole('button', { name: '下载', exact: true }).click()
      const result = test.info().outputPath(name)
      await (await downloaded).saveAs(result)
      return result
    }
    const first = await saveWebAs('title.mold')
    const reopened = parseMoldContainer(await readFile(first))
    expect(reopened.ket).toContain('构象对照')
    expect(reopened.pluginData).toEqual(expected.pluginData)
    expect(reopened.warnings).toEqual([])
    await openDesktop(first)

    // Exercise the mobile lifecycle port in a real browser with a shell-supplied suspend signal.
    await web.locator('.bottom-view-bar').getByTestId('mold-text').click()
    await web.locator('[data-ketcher-editor]:visible').getByTestId('ketcher-canvas').click({ position: { x: 300, y: 180 } })
    await web.getByTestId('inline-text-editor').fill('挂起前批注')
    await web.getByTestId('inline-text-editor').press('Enter')
    // Web 上另存为只是下载一份副本，当前图稿仍是 conformers.mold（F-090）。
    await expect(web).toHaveTitle(/^\*conformers/)
    await web.evaluate(async () => {
      const url = performance.getEntriesByType('resource').find(({ name }) => name.includes('/document/crashRecovery.ts'))!.name
      const recovery: typeof import('../../packages/core/src/services/document/crashRecovery') = await import(url)
      let suspend!: () => Promise<void>
      const unsubscribe = recovery.bindDocumentLifecycle({
        onSuspend: (listener) => { suspend = listener; return () => undefined },
        onResume: () => () => undefined,
      })
      await suspend()
      unsubscribe?.()
    })
    await web.reload()
    const recovery = web.getByRole('dialog', { name: '恢复未保存的文档' })
    await expect(recovery.getByTestId('recovery-draft')).toContainText('conformers.mold')
    await recovery.getByTestId('recovery-restore-all').click()
    await expect(web).toHaveTitle(/conformers-恢复副本/)
    expect(await web.evaluate(() => window.ketcher!.getKet())).toContain('挂起前批注')
    await web.evaluate(async () => {
      const edited = JSON.parse(await window.ketcher!.getKet())
      edited.mol0.bonds[0].type = 2
      await window.ketcher!.setMolecule(JSON.stringify(edited))
    })
    const second = await saveWebAs('changed.mold')
    const changed = parseMoldContainer(await readFile(second))
    expect(changed.pluginData).toEqual(expected.pluginData)
    expect(changed.manifest.document.id).toBe(expected.manifest.document.id)
    const bound = changed.pluginData.find(({ descriptor }) => descriptor.binding)!.descriptor
    expect(() => requireCurrentMolecule(changed.ket, bound)).toThrow('待复核')
    await openDesktop(second)
    await expect(desktop.getByText(/构象与当前结构的对应关系待复核/).first()).toBeVisible()
  } finally {
    await browser.close()
  }
})
