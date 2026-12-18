import { mkdir, rm } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type ElectronApplication } from '@playwright/test'
import { _electron as electron } from 'playwright'

const testDirectory = path.resolve('test-results', 'optimization')
let app: ElectronApplication

async function launch() {
  delete process.env.ELECTRON_RENDERER_URL
  const executablePath = process.env.MOLDESIGN_EXECUTABLE
  app = await electron.launch({
    ...(executablePath ? { executablePath } : { args: ['dist-test'], cwd: process.cwd() }),
    env: {
      ...process.env,
      MOLDESIGN_USER_DATA_DIR: path.join(testDirectory, 'user-data'),
      MOLDESIGN_DIALOG_BACKEND: 'electron',
    },
  })
  const page = await app.firstWindow()
  await page.waitForFunction(() => Boolean(window.ketcher), undefined, { timeout: 45_000 })
  return page
}

test.beforeEach(async () => {
  await rm(testDirectory, { recursive: true, force: true })
  await mkdir(testDirectory, { recursive: true })
})

test.afterEach(async () => {
  if (!app) return
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false })
  }).catch(() => undefined)
  await app.close()
})

test('uses one shared WASM service safely across ten tabs and rapid switching', async () => {
  const page = await launch()
  for (let index = 0; index < 10; index++) {
    if (index > 0) {
      await page.locator('.new-document-button').click()
      await expect(page.locator('.document-tab')).toHaveCount(index + 1)
    }
    await page.waitForFunction(() => {
      const active = document.querySelector('.editor-tab-content.active')
      return active?.contains(window.ketcher!.editor.render.clientArea) === true
    })
    await page.evaluate((count) => window.ketcher!.setMolecule('C'.repeat(count)), index + 1)
    await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(index + 1)
  }
  for (let index = 9; index >= 0; index--) {
    await page.locator('.document-tab').nth(index).click()
    await expect.poll(() => page.evaluate(() => window.ketcher!.editor.struct().atoms.size)).toBe(index + 1)
  }
  await expect(page.getByTestId('editor-status')).toHaveText('分子结构编辑器已就绪')
  await expect(page.locator('[role="alert"]')).toHaveCount(0)
})

test('updates the settings preview immediately while cancel and apply keep their boundaries', async () => {
  const page = await launch()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  const before = await page.evaluate(() => window.ketcher!.editor.options().bondThickness)
  await page.getByRole('button', { name: '样式', exact: true }).click()
  const preview = page.getByTestId('style-preview-canvas')
  await expect(preview.locator('svg')).toBeVisible({ timeout: 15_000 })
  const initial = await preview.innerHTML()
  await page.getByLabel('键线宽').fill('2.8')
  await expect.poll(() => preview.innerHTML()).not.toBe(initial)
  await page.getByRole('button', { name: '取消', exact: true }).click()
  expect(await page.evaluate(() => window.ketcher!.editor.options().bondThickness)).toBe(before)

  await page.getByRole('button', { name: '样式', exact: true }).click()
  await page.getByLabel('键线宽').fill('2.8')
  await page.getByTestId('apply-settings').click()
  expect(await page.evaluate(() => window.ketcher!.editor.options().bondThickness)).toBe(2.8)
})
