import { expect, test } from '@playwright/test'
import { closeApps, launchApp } from './helpers'

test.afterEach(closeApps)

const openSettings = async (page: import('@playwright/test').Page) => {
  await page.getByRole('button', { name: '≡ 菜单' }).click()
  await page.locator('.menu-primary').getByRole('button', { name: /^工具/ }).click()
  await page.locator('.menu-command-list').getByRole('button', { name: /^设置/ }).click()
  const dialog = page.getByRole('dialog', { name: '样式设计', exact: true })
  await expect(dialog).toBeVisible()
  return dialog
}

test('样式设计打开即图稿样式单页：六组分区可辨，无通用/样式页签', async () => {
  const { page } = await launchApp()
  const dialog = await openSettings(page)
  // T03.4：不再有「通用」「图稿样式」切换页签，打开就是样式内容。
  await expect(dialog.getByRole('tablist')).toHaveCount(0)
  for (const name of ['化学键', '箭头', '立体标记', '文本', '基础图形', '预设']) {
    await expect(dialog.getByRole('heading', { name, exact: true })).toBeVisible()
  }
  const sections = dialog.locator('.settings-section')
  await expect(sections).toHaveCount(6)
  const edges = await sections.evaluateAll(nodes => nodes.map(node => {
    const box = node.getBoundingClientRect()
    return { top: box.top, bottom: box.bottom, line: getComputedStyle(node).borderTopWidth, overflow: node.scrollWidth - node.clientWidth }
  }))
  for (const [index, section] of edges.entries()) {
    expect(section.line).toBe('1px')
    expect(section.overflow).toBeLessThanOrEqual(1)
    if (index) expect(section.top - edges[index - 1].bottom).toBeGreaterThanOrEqual(12)
  }
  const geometry = await dialog.evaluate((node) => {
    const form = node.querySelector('.settings-form')!.getBoundingClientRect()
    const preview = node.querySelector('.settings-preview')!.getBoundingClientRect()
    return { formLeft: form.left, formTop: form.top, previewLeft: preview.left, previewTop: preview.top, overflow: node.scrollWidth - node.clientWidth }
  })
  expect(geometry.previewLeft).toBeGreaterThan(geometry.formLeft)
  expect(Math.abs(geometry.previewTop - geometry.formTop)).toBeLessThanOrEqual(1)
  expect(geometry.overflow).toBeLessThanOrEqual(0)
})

test('键长取消还原已应用值，应用后画布采用；预设载入仍可用', async () => {
  const { page } = await launchApp()
  const initial = await page.evaluate(() => window.ketcher!.editor.render.options.microModeScale)
  const dialog = await openSettings(page)
  const length = dialog.getByRole('spinbutton', { name: '键长', exact: true })
  const originalLength = await length.inputValue()
  await length.fill('39')
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await page.getByTestId('mold-app-settings').click()
  const reopened = page.getByRole('dialog', { name: '样式设计', exact: true })
  await expect(reopened.getByRole('spinbutton', { name: '键长', exact: true })).toHaveValue(originalLength)
  await reopened.getByRole('button', { name: '取消', exact: true }).click()
  expect(await page.evaluate(() => window.ketcher!.editor.render.options.microModeScale)).toBe(initial)

  const dialog2 = await openSettings(page)
  await dialog2.getByRole('spinbutton', { name: '键长', exact: true }).fill('39')
  await dialog2.getByRole('button', { name: '应用', exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.ketcher!.editor.render.options.microModeScale)).toBe(52)

  const dialog3 = await openSettings(page)
  await dialog3.getByRole('combobox', { name: '选择预设' }).selectOption('acs-1996')
  await dialog3.getByRole('button', { name: '载入', exact: true }).click()
  await expect(dialog3.getByRole('combobox', { name: '键长单位' })).toHaveValue('pt')
  await expect(dialog3.getByRole('spinbutton', { name: '键长', exact: true })).toHaveValue('14.4')
  await dialog3.getByRole('spinbutton', { name: '键长', exact: true }).fill('0')
  await expect(dialog3.getByTestId('apply-settings')).toBeDisabled()
})

test('样式设计允许小字号，应用后保留字号和上下标并限制边界', async () => {
  const { page } = await launchApp()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  const dialog = await openSettings(page)
  const size = dialog.getByRole('spinbutton', { name: '字号', exact: true })
  const sub = dialog.getByRole('spinbutton', { name: '上下标字号', exact: true })
  for (const input of [size, sub]) {
    await input.fill('0')
    await expect(input).toHaveValue('1')
    await input.fill('97')
    await expect(input).toHaveValue('96')
  }
  await dialog.getByRole('combobox', { name: '字号单位', exact: true }).selectOption('px')
  await dialog.getByRole('combobox', { name: '上下标单位', exact: true }).selectOption('px')
  await size.fill('4')
  await size.clear()
  await size.blur()
  await expect(size).toHaveValue('4')
  await sub.fill('1')
  await dialog.getByRole('button', { name: '应用', exact: true }).click()
  await expect.poll(() => page.evaluate(() => {
    const options = window.ketcher!.editor.render.options
    return [options.fontszInPx, options.fontszsubInPx]
  })).toEqual([4, 1])
  await expect.poll(() => page.locator('.editor-tab-content.active svg text').evaluateAll(labels =>
    labels.filter(el => el.textContent?.includes('O')).map(el => getComputedStyle(el).fontSize)
  )).toContain('4px')
  await openSettings(page)
  await expect(size).toHaveValue('4')
  await expect(sub).toHaveValue('1')
})
