import { expect, test } from '@playwright/test'
import { closeApps, launchApp } from './helpers'

test.afterEach(closeApps)

test('T06 layout: four annotation rows, expanded choices and no standalone rotate', async () => {
  test.setTimeout(120_000)
  const { page } = await launchApp()
  await expect(page.getByTestId('mold-bracket-square')).toBeVisible()
  await expect(page.getByTestId('mold-rgroup-label')).toBeVisible()
  await expect(page.getByTestId('mold-charge-plus')).toBeVisible()
  await expect(page.getByTestId('mold-charge-minus')).toBeVisible()
  await expect(page.getByTestId('mold-enhanced-stereo')).toBeVisible()
  await expect(page.getByTestId('mold-radical')).toBeVisible()
  await expect(page.getByTestId('mold-transform-rotate')).toHaveCount(0)

  await page.getByTestId('mold-bracket-square').click({ delay: 550 })
  await expect(page.getByTestId('mold-bracket-square-choice')).toBeVisible()
  await expect(page.getByTestId('mold-bracket-round')).toBeVisible()
  await expect(page.getByTestId('mold-bracket-curly')).toBeVisible()
  await page.getByTestId('mold-bracket-round').click()
  await expect(page.locator('.left-tool-panel')).toHaveAttribute('data-active-tool', 'bracket.round')

  await page.getByTestId('mold-charge-plus').click({ delay: 550 })
  await expect(page.getByTestId('mold-charge-plus-circle')).toBeVisible()
  await expect(page.getByTestId('mold-charge-plus-radical')).toBeVisible()
  await page.keyboard.press('Escape')

  await page.getByTestId('mold-radical').click({ delay: 550 })
  await expect(page.getByTestId('mold-lone-pair')).toBeVisible()
  await page.keyboard.press('Escape')

  await page.getByTestId('mold-rgroup-label').click({ delay: 550 })
  await expect(page.getByTestId('mold-group-me')).toBeVisible()
  await expect(page.getByTestId('mold-group-et')).toBeVisible()
  await expect(page.getByTestId('mold-group-ph')).toBeVisible()

  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 1024, height: 700 })
  const scroll = page.getByTestId('mold-left-toolbar-buttons')
  await expect.poll(() => scroll.evaluate(el => [el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight])).toEqual([0, 0])
  // The shell enforces a minimum height of 700. Simulate an actually constrained tool area.
  await scroll.evaluate(el => { el.style.maxHeight = '360px' })
  await expect.poll(() => scroll.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true)
  await page.getByTestId('mold-radical').scrollIntoViewIfNeeded()
  await expect(page.getByTestId('mold-radical')).toBeInViewport()
  expect(await scroll.evaluate(el => el.scrollTop)).toBeGreaterThan(0)
})
