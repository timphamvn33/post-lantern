import { expect, test } from '@playwright/test'
import { openSections, setUp, signIn, watchForProblems } from './helpers'

test('an owner ticks the holidays to get posts for', async ({ page }) => {
  const problems = watchForProblems(page)
  await signIn(page, `holiday-${Date.now()}@example.com`)
  await setUp(page, 'Oak Barber')

  await page.getByLabel(/Halloween/).check()
  await page.getByLabel(/Thanksgiving/).check()
  await page.getByRole('button', { name: 'Save holidays' }).click()
  // Near a ticked holiday, saving also drafts its post.
  await expect(page.getByRole('status')).toContainText(/Holidays saved|holiday post/)
  await page.reload()
  await openSections(page)
  await expect(page.getByLabel(/Halloween/)).toBeChecked()
  await expect(page.getByLabel(/Christmas/)).not.toBeChecked()
  expect(problems).toEqual([])
})
