import { expect, test } from '@playwright/test'
import { watchForProblems } from './helpers'

test('the light and dark switch follows the device and remembers the choice', async ({ page }) => {
  const problems = watchForProblems(page)
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor)
  const toggle = page.getByRole('button', { name: 'Switch between light and dark' })

  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('/signin')
  const light = await background()
  await expect(toggle.locator('.moon')).toBeVisible()
  await expect(toggle.locator('.sun')).toBeHidden()

  await toggle.click()
  await expect.poll(background).toBe('rgb(0, 0, 0)')
  expect(light).not.toBe('rgb(0, 0, 0)')

  await page.reload()
  expect(await background()).toBe('rgb(0, 0, 0)')
  await expect(toggle.locator('.sun')).toBeVisible()
  await expect(toggle.locator('.moon')).toBeHidden()

  await toggle.click()
  await expect.poll(background).toBe(light)
  expect(problems).toEqual([])
})
