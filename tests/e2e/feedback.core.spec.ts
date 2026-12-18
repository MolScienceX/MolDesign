import { createHash } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { closeApps, launchApp } from './helpers'

test.afterEach(closeApps)

test('反馈弹层使用固定离线二维码，Esc 关闭并回焦入口', async () => {
  const { app, page } = await launchApp()
  if (!app) await page.context().setOffline(true)
  const entry = page.getByRole('button', { name: '反馈', exact: true })
  await entry.click()
  const panel = page.getByTestId('feedback-popover')
  await expect(panel).toBeVisible()
  await expect(panel).toHaveCount(1)
  const image = page.getByTestId('feedback-qr')
  await expect(image).toBeVisible()
  await expect.poll(() => image.evaluate((node: HTMLImageElement) => node.naturalWidth)).toBe(592)
  expect(await image.evaluate((node: HTMLImageElement) => node.naturalHeight)).toBe(592)
  const source = await image.getAttribute('src')
  expect(source).toMatch(/^data:image\/png;base64,/)
  expect(createHash('sha256').update(Buffer.from(source!.split(',')[1], 'base64')).digest('hex'))
    .toBe('19e7684566e4a63173887c2004973961c33fad1d1c68891dd55ef746b7ac2386')
  // 二维码下方完整显示提示，只有「点击填写」四个字是链接（AC-027）。
  const row = panel.getByTestId('feedback-link-row')
  await expect(row).toHaveText('扫码困难？可点击填写')
  const link = panel.getByTestId('feedback-link')
  await expect(link).toHaveText('点击填写')
  await expect(link).toHaveAttribute('href', 'https://f.kdocs.cn/g/KlGYnPPI/')
  await page.screenshot({ path: test.info().outputPath(`feedback-${test.info().project.name}.png`) })
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  await expect(entry).toBeFocused()
  await entry.click()
  await expect(panel).toHaveCount(1)
  await panel.getByRole('button', { name: '关闭', exact: true }).click()
  await expect(entry).toBeFocused()
})

test('点「点击填写」把二维码表单交给系统浏览器，返回后图稿、选区与保存点保持', async () => {
  const { app, page } = await launchApp()
  const url = page.url()
  await page.evaluate(() => window.ketcher!.setMolecule('CCO'))
  await page.locator('.bottom-view-bar').getByTestId('mold-select-rectangle').click()
  await page.locator('[data-ketcher-editor]:visible [data-atom-id="1"]').click()
  const before = await page.evaluate(async () => ({
    ket: await window.ketcher!.getKet(),
    selection: window.ketcher!.editor.selection(),
    saved: document.querySelector('[data-testid="document-state"]')?.textContent,
  }))
  await page.getByRole('button', { name: '反馈', exact: true }).click()
  const panel = page.getByTestId('feedback-popover')
  await expect(panel).toBeVisible()
  const link = panel.getByTestId('feedback-link')
  if (app) {
    // 桌面壳：链接不得在应用内导航，只把同一地址交给系统浏览器。
    await app.evaluate(({ shell }) => {
      const probe = globalThis as unknown as { __openedExternal?: string[] }
      probe.__openedExternal = []
      ;(shell as unknown as { openExternal: (target: string) => Promise<void> }).openExternal = async (target: string) => {
        probe.__openedExternal!.push(target)
      }
    })
    await link.click()
    const opened = await app.evaluate(() => (globalThis as unknown as { __openedExternal?: string[] }).__openedExternal)
    expect(opened).toEqual(['https://f.kdocs.cn/g/KlGYnPPI/'])
  } else {
    await page.evaluate(() => {
      const probe = window as unknown as { __openedExternal?: string }
      window.open = ((target: string) => { probe.__openedExternal = target; return null }) as typeof window.open
    })
    await link.click()
    expect(await page.evaluate(() => (window as unknown as { __openedExternal?: string }).__openedExternal))
      .toBe('https://f.kdocs.cn/g/KlGYnPPI/')
  }
  expect(page.url()).toBe(url)
  await expect(panel).toBeVisible()
  expect(await page.evaluate(async () => ({
    ket: await window.ketcher!.getKet(),
    selection: window.ketcher!.editor.selection(),
    saved: document.querySelector('[data-testid="document-state"]')?.textContent,
  }))).toEqual(before)
  await page.screenshot({ path: test.info().outputPath(`feedback-link-${test.info().project.name}.png`) })
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  await expect(page.getByRole('button', { name: '反馈', exact: true })).toBeFocused()
})

test('经更多功能或完整菜单打开反馈，关闭后回到对应入口', async () => {
  const { page } = await launchApp()
  await page.getByRole('button', { name: '反馈', exact: true }).focus()
  await page.keyboard.press('Delete')
  const more = page.getByTestId('mold-overflow')
  await expect(more).toBeFocused()
  await page.keyboard.press('Enter')
  const feedback = page.locator('.more-commands').getByRole('button', { name: '反馈', exact: true })
  await feedback.focus()
  await page.keyboard.press('Enter')
  const panel = page.getByTestId('feedback-popover')
  await expect(panel).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(more).toBeFocused()

  const menu = page.getByRole('button', { name: '≡ 菜单' })
  await menu.click()
  await page.locator('.menu-primary').getByRole('button', { name: /^帮助/ }).click()
  await page.locator('.menu-command-list').getByRole('button', { name: '反馈', exact: true }).click()
  await panel.getByRole('button', { name: '关闭', exact: true }).click()
  await expect(menu).toBeFocused()
})
