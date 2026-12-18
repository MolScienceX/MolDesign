import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { closeApps, launchApp } from './helpers'
import { openStyleSettings } from './helpers/documentStyle'

test.afterEach(closeApps)

const evidenceDirectory = process.env.PRESET_EVIDENCE_DIR
async function evidence(name: string, body: string | Buffer): Promise<void> {
  if (!evidenceDirectory) return
  await mkdir(evidenceDirectory, { recursive: true })
  await writeFile(path.join(evidenceDirectory, name), body)
}

interface ReadPlan { delay: number; list?: unknown[] }
interface PresetState { reads: number; writes: number; failRead: boolean; failWrite: boolean; plans: ReadPlan[] }

async function installPresetIpc(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ ipcMain }) => {
    const store = globalThis as unknown as { __presetTest: PresetState }
    store.__presetTest = { reads: 0, writes: 0, failRead: false, failWrite: false, plans: [] }
    const handlers = (ipcMain as unknown as {
      _invokeHandlers: Map<string, (event: unknown, ...args: unknown[]) => unknown>
    })._invokeHandlers
    for (const channel of ['preferences:get-presets', 'preferences:set-presets']) {
      const original = handlers.get(channel)
      if (!original) throw new Error(`找不到 ${channel} 处理器`)
      handlers.set(channel, async (event, ...args) => {
        const state = store.__presetTest
        if (channel === 'preferences:get-presets') {
          state.reads += 1
          if (state.failRead) throw new Error('preset read failed')
          const plan = state.plans.shift()
          if (plan) {
            if (plan.delay > 0) await new Promise((resolve) => setTimeout(resolve, plan.delay))
            return plan.list ?? original(event, ...args)
          }
          return original(event, ...args)
        }
        state.writes += 1
        if (state.failWrite) throw new Error('preset write failed')
        return original(event, ...args)
      })
    }
  })
}

const presetState = (app: ElectronApplication): Promise<PresetState> =>
  app.evaluate(() => (globalThis as unknown as { __presetTest: PresetState }).__presetTest)

const configurePresetTest = (app: ElectronApplication, patch: Partial<PresetState>): Promise<void> =>
  app.evaluate((_electron, value) => {
    Object.assign((globalThis as unknown as { __presetTest: PresetState }).__presetTest, value)
  }, patch)

async function seedPresetA(page: Page): Promise<void> {
  const dialog = await openStyleSettings(page)
  await dialog.getByRole('combobox', { name: '键长单位' }).selectOption('px')
  await dialog.getByRole('spinbutton', { name: '键长', exact: true }).fill('27')
  await dialog.getByRole('textbox', { name: '新预设名称', exact: true }).fill('预设A')
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect(dialog.getByRole('combobox', { name: '选择预设' }).locator('option', { hasText: '预设A' })).toHaveCount(1)
  await dialog.getByRole('button', { name: '设为默认', exact: true }).click()
  await page.waitForTimeout(300)
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(dialog).toHaveCount(0)
}

test('读取失败保护：不能把未知列表写成空，重读后保留 A 和默认值并可保存 B', async ({}, testInfo) => {
  test.skip(!test.info().project.name.startsWith('electron'), '读取失败注入依赖主进程 IPC')
  let { app, page } = await launchApp()
  if (!app) throw new Error('需要桌面壳')
  await seedPresetA(page)
  await closeApps()
  ;({ app, page } = await launchApp())
  if (!app) throw new Error('需要桌面壳')
  await installPresetIpc(app)
  await configurePresetTest(app, { failRead: true })

  let dialog = await openStyleSettings(page)
  await expect(dialog.getByTestId('preset-read-error')).toContainText('无法读取预设列表')
  await evidence('preset-read-error.png', await page.screenshot())
  await expect(dialog.getByRole('button', { name: '保存', exact: true })).toBeDisabled()
  await expect(dialog.getByRole('button', { name: '删除预设', exact: true })).toBeDisabled()
  await expect(dialog.getByRole('button', { name: '设为默认', exact: true })).toBeDisabled()
  await dialog.getByRole('textbox', { name: '新预设名称', exact: true }).fill('预设B')
  await expect(dialog.getByRole('button', { name: '保存', exact: true })).toBeDisabled()
  expect((await presetState(app)).writes).toBe(0)

  await dialog.getByTestId('retry-preset-read').click()
  await expect(dialog.getByTestId('preset-read-error')).toContainText('无法读取预设列表')
  expect((await presetState(app)).writes).toBe(0)

  await configurePresetTest(app, { failRead: false })
  await dialog.getByTestId('retry-preset-read').click()
  await expect(dialog.getByRole('combobox', { name: '选择预设' }).locator('option', { hasText: '预设A' })).toHaveCount(1)
  await expect(dialog.getByRole('button', { name: '保存', exact: true })).toBeEnabled()
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect(dialog.getByRole('combobox', { name: '选择预设' }).locator('option', { hasText: '预设B' })).toHaveCount(1)
  expect((await presetState(app)).writes).toBe(1)
  await dialog.getByRole('button', { name: '取消', exact: true }).click()

  await closeApps()
  ;({ app, page } = await launchApp())
  if (!app) throw new Error('需要桌面壳')
  dialog = await openStyleSettings(page)
  const options = dialog.getByRole('combobox', { name: '选择预设' }).locator('option')
  await expect(options.filter({ hasText: '预设A' })).toHaveCount(1)
  await expect(options.filter({ hasText: '预设B' })).toHaveCount(1)
  await expect(options.filter({ hasText: '默认' })).toHaveCount(1)

  const prefs = JSON.parse(await readFile(testInfo.outputPath('user-data/moldesign-preferences.json'), 'utf8')) as {
    userPresets?: { id: string; name: string; style: { bondLength?: number } }[]
  }
  const names = (prefs.userPresets ?? []).map((preset) => preset.name)
  expect(names).toEqual(expect.arrayContaining(['预设A', '预设B', '默认']))
  const userDefault = (prefs.userPresets ?? []).find((preset) => preset.id === 'default')
  expect(userDefault?.style.bondLength).toBe(27)
  await evidence('preset-readback.json', JSON.stringify({ before: ['预设A', '默认'], after: names, defaultBondLength: userDefault?.style.bondLength }, null, 2))
  await evidence('preset-list-reopened.png', await page.screenshot())
})

test('延迟读取：列表未就绪时保存被禁用，读回 A 后可保存 B', async () => {
  test.skip(!test.info().project.name.startsWith('electron'), '延迟读取注入依赖主进程 IPC')
  let { app, page } = await launchApp()
  if (!app) throw new Error('需要桌面壳')
  await seedPresetA(page)
  await closeApps()
  ;({ app, page } = await launchApp())
  if (!app) throw new Error('需要桌面壳')
  await installPresetIpc(app)
  await configurePresetTest(app, { plans: [{ delay: 1200 }] })

  const dialog = await openStyleSettings(page)
  const save = dialog.getByRole('button', { name: '保存', exact: true })
  await expect(save).toBeDisabled()
  await dialog.getByRole('textbox', { name: '新预设名称', exact: true }).fill('预设B')
  await expect(save).toBeDisabled()
  expect((await presetState(app)).writes).toBe(0)

  await expect(dialog.getByRole('combobox', { name: '选择预设' }).locator('option', { hasText: '预设A' })).toHaveCount(1)
  await expect(save).toBeEnabled()
  await save.click()
  await expect(dialog.getByRole('combobox', { name: '选择预设' }).locator('option', { hasText: '预设B' })).toHaveCount(1)
  expect((await presetState(app)).writes).toBe(1)
  await dialog.getByRole('button', { name: '取消', exact: true }).click()

  await closeApps()
  ;({ app, page } = await launchApp())
  if (!app) throw new Error('需要桌面壳')
  const reopened = await openStyleSettings(page)
  const options = reopened.getByRole('combobox', { name: '选择预设' }).locator('option')
  await expect(options.filter({ hasText: '预设A' })).toHaveCount(1)
  await expect(options.filter({ hasText: '预设B' })).toHaveCount(1)
})
test('空列表首次正常保存：可信空列表中可直接建立第一个预设', async () => {
  test.skip(!test.info().project.name.startsWith('electron'), 'IPC 计数依赖桌面主进程')
  const { app, page } = await launchApp()
  if (!app) throw new Error('需要桌面壳')
  await installPresetIpc(app)
  const dialog = await openStyleSettings(page)
  await expect(dialog.getByTestId('preset-loading')).toHaveCount(0)
  await dialog.getByRole('textbox', { name: '新预设名称', exact: true }).fill('第一个预设')
  const save = dialog.getByRole('button', { name: '保存', exact: true })
  await expect(save).toBeEnabled()
  await save.click()
  await expect(dialog.getByRole('combobox', { name: '选择预设' }).locator('option', { hasText: '第一个预设' })).toHaveCount(1)
  expect((await presetState(app)).writes).toBe(1)
})

test('浏览器偏好读取失败后重试，保留原有预设及默认值', async () => {
  test.skip(!test.info().project.name.startsWith('web'), '浏览器存储场景')
  const { page } = await launchApp()
  await seedPresetA(page)
  const key = 'moldesign:store:preferences'
  const initial = await page.evaluate((key) => {
    const original = Storage.prototype.getItem
    const saved = original.call(localStorage, key)
    Storage.prototype.getItem = function (name) {
      if (name === key && !sessionStorage.getItem('preset-read-available')) throw new Error('temporary read failure')
      return original.call(this, name)
    }
    return saved
  }, key)
  expect(initial).toContain('预设A')
  const dialog = await openStyleSettings(page)
  await expect(dialog.getByTestId('preset-read-error')).toBeVisible()
  const save = dialog.getByRole('button', { name: '保存', exact: true })
  await dialog.getByRole('textbox', { name: '新预设名称', exact: true }).fill('预设B')
  await expect(save).toBeDisabled()
  await page.evaluate(() => sessionStorage.setItem('preset-read-available', '1'))
  expect(await page.evaluate((key) => localStorage.getItem(key), key)).toBe(initial)
  await dialog.getByTestId('retry-preset-read').click()
  await expect(save).toBeEnabled()
  await save.click()
  await expect(dialog.getByRole('combobox', { name: '选择预设' }).locator('option', { hasText: '预设B' })).toHaveCount(1)
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  const reopened = await openStyleSettings(page)
  const options = reopened.getByRole('combobox', { name: '选择预设' }).locator('option')
  for (const name of ['预设A', '预设B', '默认']) await expect(options.filter({ hasText: name })).toHaveCount(1)
  const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).userPresets as { id: string; style: { bondLength: number } }[], key)
  expect(stored.find((preset) => preset.id === 'default')?.style.bondLength).toBe(27)
})
