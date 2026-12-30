import { expect, test } from '@playwright/test'
import { closeApps, launchApp, nmrContent } from './helpers'

test.afterEach(closeApps)

test('Web opening a spectrum keeps the nucleus menu responsive', async ({}, info) => {
  test.skip(info.project.name !== 'web-prod', 'Measures the production Web UI')
  test.setTimeout(180000)
  const { page } = await launchApp()
  const group = page.getByRole('button', { name: 'NMR谱学预测', exact: true })
  const carbon = page.getByRole('button', { name: '¹³C 预测', exact: true })
  const result = page.getByTestId('nmr-modal')
  await expect(group).toBeEnabled({ timeout: 30000 })
  await page.evaluate(() => window.ketcher!.setMolecule('c1ccccc1'))
  const monitor = await page.evaluateHandle(() => {
    const tasks: number[] = []
    const observer = new PerformanceObserver(list => {
      for (const item of list.getEntries()) tasks.push(item.duration)
    })
    observer.observe({ type: 'longtask' })
    return { tasks, observer }
  })
  const times: number[] = []
  for (let i = 0; i < 20; i++) {
    await monitor.evaluate(({ tasks, observer }) => {
      observer.takeRecords()
      tasks.length = 0
    })
    await group.click()
    await expect(result).toBeVisible()
    await group.click({ delay: 550 })
    await expect(carbon).toBeVisible({ timeout: 1500 })
    await expect(page.locator('[data-nmr-window-id]')).toHaveCount(1)
    await expect(nmrContent(result).locator('.nmr-shift-label')).toHaveCount(1, { timeout: 30000 })
    const durations = await monitor.evaluate(({ tasks, observer }) =>
      [...tasks, ...observer.takeRecords().map(entry => entry.duration)])
    times.push(...durations)
    expect(Math.max(0, ...durations), 'long tasks in ms: ' + durations.join(', ')).toBeLessThanOrEqual(60)
    await result.getByRole('button', { name: '关闭 NMR 预测' }).click()
    await expect(result).toHaveCount(0)
    await expect(carbon).toHaveCount(0)
  }
  await monitor.evaluate(({ observer }) => observer.disconnect())
  await info.attach('opening-long-tasks-ms', { body: JSON.stringify(times), contentType: 'application/json' })
})
