import { expect, test } from '@playwright/test'
import { closeApps, expectStructure, isBrowser, launchApp } from './helpers'

test.afterEach(closeApps)

test('应用内结构提示一次且粘贴得到同一片段', async () => {
  test.skip(!isBrowser(), 'Web 应用内剪贴板专项')
  const { page } = await launchApp()
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin })
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await page.evaluate(() => window.ketcher!.editor.selection('all'))

  await page.keyboard.press('Control+C')
  await expect(page.getByRole('alert')).toContainText('已复制应用内结构')
  await expect(page.getByRole('alert')).toHaveCount(1)
  await page.keyboard.press('Control+V')
  await expectStructure(page, 6, 4)
})

test('右键 SMILES 提示一次且系统文本匹配选区', async () => {
  test.skip(!isBrowser(), 'Web 文本剪贴板专项')
  const { page } = await launchApp()
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin })
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await page.evaluate(() => window.ketcher!.editor.selection('all'))
  await page.locator('[data-atom-id="0"]').click({ button: 'right', force: true })
  await page.getByRole('menuitem', { name: /^复制为/ }).click()
  await page.getByRole('menuitem', { name: '复制为 SMILES', exact: true }).click()

  await expect(page.getByRole('alert')).toContainText('已复制 SMILES 文本')
  await expect(page.getByRole('alert')).toHaveCount(1)
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('CCO')
})

test('慢 SMILES 转换结束后，系统剪贴板仍是新图稿', async () => {
  test.skip(!isBrowser(), 'Web 文本剪贴板专项')
  const { page } = await launchApp()
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin })
  let start!: () => void
  const started = new Promise<void>((resolve) => { start = resolve })
  let release!: () => void
  const paused = new Promise<void>((resolve) => { release = resolve })
  await page.exposeFunction('pauseFirstSmiles', () => { start(); return paused })
  await page.evaluate(async () => {
    const ketcher = window.ketcher!
    await ketcher.setMolecule('CCO')
    await navigator.clipboard.writeText('ready')
    const factory = ketcher.formatterFactory
    const create = factory.create.bind(factory)
    let first = true
    factory.create = (format, ...args) => {
      const formatter = create(format, ...args)
      if (String(format) === 'smiles' && first) {
        first = false
        const serialize = formatter.getStringFromStructureAsync.bind(formatter)
        formatter.getStringFromStructureAsync = async (...params) => {
          const result = await serialize(...params)
          await (window as unknown as { pauseFirstSmiles: () => Promise<void> }).pauseFirstSmiles()
          return result
        }
      }
      return formatter
    }
  })
  await page.evaluate(() => window.ketcher!.editor.selection('all'))
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: /^编辑/ }).click()
  await page.locator('.menu-command-list').getByRole('button', { name: '复制为 SMILES', exact: true }).click()
  await started
  await page.evaluate(() => window.ketcher!.setMolecule('N'))
  await page.evaluate(() => window.ketcher!.editor.selection('all'))
  await page.locator('[data-atom-id="0"]').click({ button: 'right', force: true })
  await page.getByRole('menuitem', { name: /^复制为/ }).click()
  await page.getByRole('menuitem', { name: '复制为 SMILES', exact: true }).click()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('ready')
  release()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('N')
  await expect(page.getByRole('alert').filter({ hasText: '已复制 SMILES 文本' })).toHaveCount(1)
})

test('文字焦点保持原生 Ctrl+C 且不产生结构复制提示', async () => {
  test.skip(!isBrowser(), 'Web 原生文本复制专项')
  const { page } = await launchApp()
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin })
  await page.evaluate(() => {
    const input = document.createElement('input')
    input.value = '普通文本'
    document.body.append(input)
    input.focus()
    input.select()
  })

  await page.keyboard.press('Control+C')
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('普通文本')
  await expect(page.getByRole('alert')).toHaveCount(0)
})
