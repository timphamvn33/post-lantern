import { expect, test } from '@playwright/test'
import sharp from 'sharp'
import { setUp, signIn, watchForProblems } from './helpers'

test('an owner sets up a business, and another cannot see its photo', async ({ page, browser }) => {
  const problems = watchForProblems(page)
  const run = Date.now()

  const response = await page.goto('/signin')
  expect(response!.headers()['content-security-policy']).toContain("frame-ancestors 'none'")

  await signIn(page, `owner-${run}@example.com`)

  // A mistake keeps what was typed.
  await page.getByLabel('Business name').fill('Rose Nails')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('We need your agreement')).toBeVisible()
  await expect(page.getByLabel('Business name')).toHaveValue('Rose Nails')
  await setUp(page, 'Rose Nails')

  // The schedule is set on the Posts page; there is no separate business page.
  await expect(page.getByRole('link', { name: 'Business', exact: true })).toHaveCount(0)
  const schedule = page.locator('section', { has: page.getByRole('heading', { name: 'Posting schedule' }) })
  await schedule.getByLabel('Tone').selectOption('playful')
  await schedule.getByLabel('Tuesday').check()
  await schedule.getByLabel('Posting time').fill('14:30')
  await schedule.getByRole('button', { name: 'Save schedule' }).click()
  await expect(page.getByRole('status')).toHaveText('Schedule saved.')
  await page.reload()
  await expect(schedule.getByLabel('Tone')).toHaveValue('playful')
  await expect(schedule.getByLabel('Tuesday')).toBeChecked()
  await expect(schedule.getByLabel('Posting time')).toHaveValue('14:30')
  for (const day of ['Monday', 'Tuesday', 'Wednesday', 'Friday']) await schedule.getByLabel(day).uncheck()
  await schedule.getByRole('button', { name: 'Save schedule' }).click()
  await expect(page.getByRole('status')).toHaveText('Choose at least one posting day.')

  await page.getByRole('link', { name: 'Prices and offers' }).click()
  await page.getByLabel('Kind').selectOption('discount')
  await page.getByLabel('Name').fill('New year offer')
  await page.getByLabel('Price in dollars').fill('35-40')
  await page.getByLabel('Ends').fill('2099-01-31')
  await page.getByRole('button', { name: 'Add' }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'Enter one price' })).toBeVisible()
  await page.getByLabel('Price in dollars').fill('')
  await page.getByLabel('Percent off').fill('10')
  await page.getByRole('button', { name: 'Add' }).click()
  await expect(page.getByRole('listitem')).toContainText('New year offer 10% off until 2099-01-31')

  await page.getByLabel('Kind').selectOption('discount')
  await page.getByLabel('Name').fill('Gel manicure')
  await page.getByLabel('Dollars off').fill('10')
  await page.getByLabel('Ends').fill('2099-01-31')
  await page.getByRole('button', { name: 'Add' }).click()
  await expect(page.getByRole('listitem').filter({ hasText: 'Gel manicure' })).toContainText('$10.00 off')

  await page.getByRole('link', { name: 'Photos' }).click()
  const jpeg = await sharp({ create: { width: 300, height: 200, channels: 3, background: '#c33' } }).jpeg().toBuffer()
  await page.getByLabel('Photo', { exact: true }).setInputFiles({ name: 'nails.jpg', mimeType: 'image/jpeg', buffer: jpeg })
  await page.getByLabel(/I have the right/).check()
  await page.getByRole('button', { name: 'Upload' }).click()
  await expect(page.getByRole('status')).toHaveText('Photo added.')
  const image = page.getByRole('img', { name: 'Uploaded photo' })
  await expect(image).toBeVisible()
  await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(300)
  const photoUrl = (await image.getAttribute('src'))!

  const other = await browser.newContext()
  const otherPage = await other.newPage()
  expect((await otherPage.request.get(photoUrl)).status()).toBe(404)
  await signIn(otherPage, `other-${run}@example.com`)
  await setUp(otherPage, 'Other Salon')
  expect((await otherPage.request.get(photoUrl)).status()).toBe(404)
  await otherPage.goto('/facts')
  await expect(otherPage.getByRole('listitem')).toHaveCount(0)
  const forged = await otherPage.request.post('/api/photos', {
    headers: { origin: 'https://evil.example' },
    multipart: { rights: 'on' },
  })
  expect(forged.status()).toBe(403)
  await other.close()

  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
  await page.goto('/photos')
  await expect(page).toHaveURL(/\/signin$/)

  expect(problems).toEqual([])
})
