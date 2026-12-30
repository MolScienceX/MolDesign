import { closeApps, launchApp } from './helpers'
import { chromium, expect, test } from '@playwright/test'
import type { Command } from '../../shared/officialState'


test('independent tabs preserve choices and only reclaim abandoned holds', async ({}, info) => {
  test.skip(info.project.name !== 'web', 'Uses the Web development module in an isolated browser context')
  test.setTimeout(180000)
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE })
  try {
    const context = await browser.newContext()
    const page = await context.newPage()
    const other = await context.newPage()
    // Minimal same-origin clients. Only the storage service is loaded in them.
    await context.route('**/state-test.html', route => route.fulfill({ contentType: 'text/html', body: '<script type="module" src="/@vite/client"></script>' }))
    for (const tab of [page, other]) await tab.goto(new URL('state-test.html', process.env.MOLDESIGN_WEB_URL ?? 'http://127.0.0.1:5217/').href)
    const send = (tab: typeof page, command: Command) => tab.evaluate(async input => {
      const path = '/officialPackage.ts'
      const service = (await import(path) as typeof import('../../shells/web/officialPackage')).officialPackage
      const { mode, counts } = await service(input)
      return { mode, counts }
    }, command)
    const status = () => send(page, { action: 'status' })
    expect((await status()).mode).toBe('enabled')
    await send(page, { action: 'acquire', id: 'out', kind: 'export' })
    await send(other, { action: 'acquire', id: 'window', kind: 'window' })
    await send(other, { action: 'acquire', id: 'worker', kind: 'calculation', nucleus: '13C' })
    expect((await status()).counts).toEqual({ calculation: 1, window: 1, export: 1 })
    await send(other, { action: 'disable' })
    await expect(send(page, { action: 'acquire', id: 'new', kind: 'export' })).rejects.toThrow()
    await send(other, { action: 'remove' })
    await other.close()
    await expect.poll(status).toEqual({ mode: 'removing', counts: { calculation: 0, window: 0, export: 1 } })
    expect((await send(page, { action: 'release', id: 'out' })).mode).toBe('removed')
    let attempts = 0
    page.on('request', request => { if (request.url().endsWith('.zip')) attempts++ })
    await page.reload({ waitUntil: 'domcontentloaded' })
    expect((await status()).mode).toBe('removed')
    expect(attempts).toBe(0)
  } finally { await browser.close() }
})

test.afterEach(closeApps)

test('unavailable package keeps both nucleus commands and refuses prediction', async ({}, info) => {
  test.skip(info.project.name !== 'web', 'Only the development server exposes the Web service module')
  test.setTimeout(180000)
  const { page } = await launchApp()
  const toggle = (action: 'disable' | 'enable') => page.evaluate(async value => {
    const path = '/officialPackage.ts'
    const service = (await import(path) as typeof import('../../shells/web/officialPackage')).officialPackage
    return service({ action: value })
  }, action)
  const button = page.getByRole('button', { name: 'NMR谱学预测', exact: true })
  await expect(button).toBeEnabled({ timeout: 30000 })
  await toggle('disable')
  await expect(button).toBeDisabled({ timeout: 10000 })
  await expect(button).toHaveAttribute('title', /已停用/)
  await page.reload()
  await expect(button).toHaveAttribute('title', /已停用/, { timeout: 45000 })
  await expect(button).toBeDisabled()
  await toggle('enable')
  await expect(button).toBeEnabled({ timeout: 10000 })
  await button.click({ delay: 550 })
  for (const title of ['¹H 预测', '¹³C 预测']) await expect(page.getByRole('button', { name: title, exact: true })).toBeVisible()
})
