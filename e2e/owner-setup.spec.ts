import { expect, test } from '@playwright/test'
import sharp from 'sharp'
import { video } from '../test/helpers/video'
import { openSections, setUp, signIn, watchForProblems } from './helpers'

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

  // Tone and time zone are set on the Posts page; there is no separate business page.
  await expect(page.getByRole('link', { name: 'Business', exact: true })).toHaveCount(0)
  const plan = page.locator('section', { has: page.getByRole('heading', { name: 'Add posts by schedule' }) })
  // The fields and their button sit on one line.
  const bottom = async (el: ReturnType<typeof plan.getByLabel>) => {
    const box = (await el.boundingBox())!
    return Math.round(box.y + box.height)
  }
  const save = await bottom(plan.getByRole('button', { name: 'Save', exact: true }))
  expect([await bottom(plan.getByLabel('Time zone')), await bottom(plan.getByLabel('Tone'))]).toEqual([save, save])
  await plan.getByLabel('Tone').selectOption('playful')
  await plan.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('status')).toHaveText('Saved.')
  await page.reload()
  await openSections(page)
  await expect(plan.getByLabel('Tone')).toHaveValue('playful')

  // Seven, fourteen or thirty days, and the choice is kept for the visit.
  await expect(plan.locator('tbody tr')).toHaveCount(7)
  await plan.getByRole('button', { name: '2 weeks' }).click()
  await expect(plan.locator('tbody tr')).toHaveCount(14)
  await page.reload()
  await openSections(page)
  await expect(plan.locator('tbody tr')).toHaveCount(14)
  await plan.getByRole('button', { name: '1 month' }).click()
  await expect(plan.locator('tbody tr')).toHaveCount(30)
  await expect(plan.locator('thead th')).toHaveCount(16)
  await plan.getByRole('button', { name: 'Show all hours' }).click()
  await expect(plan.locator('thead th')).toHaveCount(25)

  // Photos live on the Posts page; prices and offers have no page for now.
  for (const gone of ['Photos', 'Prices and offers']) await expect(page.getByRole('link', { name: gone })).toHaveCount(0)
  const jpeg = await sharp({ create: { width: 300, height: 200, channels: 3, background: '#c33' } }).jpeg().toBuffer()
  await page.getByLabel('Add a photo or short video').setInputFiles({ name: 'nails.jpg', mimeType: 'image/jpeg', buffer: jpeg })
  await page.getByLabel(/I have the right/).check()
  await page.getByLabel('Let the AI write a post about this photo').uncheck()
  await page.getByRole('button', { name: 'Upload' }).click()
  await expect(page.getByRole('status')).toHaveText('Photo added.')
  await openSections(page)
  const image = page.getByRole('img', { name: 'Uploaded photo' })
  await expect(image).toBeVisible()
  await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(300)
  const photoUrl = (await image.getAttribute('src'))!

  // A short video is kept, shown, and served in parts to the player.
  await page.getByLabel('Add a photo or short video').setInputFiles({ name: 'clip.mp4', mimeType: 'video/mp4', buffer: video() })
  await page.getByLabel(/I have the right/).check()
  await page.getByRole('button', { name: 'Upload' }).click()
  await expect(page.getByRole('status')).toHaveText('Video added.')
  await openSections(page)
  const clip = (await page.getByLabel('Uploaded video').getAttribute('src'))!
  const part = await page.request.get(clip, { headers: { range: 'bytes=4-7' } })
  expect([part.status(), part.headers()['content-type'], (await part.body()).toString()]).toEqual([206, 'video/mp4', 'ftyp'])

  const other = await browser.newContext()
  const otherPage = await other.newPage()
  expect((await otherPage.request.get(photoUrl)).status()).toBe(404)
  await signIn(otherPage, `other-${run}@example.com`)
  await setUp(otherPage, 'Other Salon')
  expect((await otherPage.request.get(photoUrl)).status()).toBe(404)
  await expect(otherPage.getByRole('img', { name: 'Uploaded photo' })).toHaveCount(0)
  const forged = await otherPage.request.post('/api/photos', {
    headers: { origin: 'https://evil.example' },
    multipart: { rights: 'on' },
  })
  expect(forged.status()).toBe(403)
  const forgedPlan = await otherPage.request.post('/api/plan', { headers: { origin: 'https://evil.example' }, multipart: { message: 'x' } })
  expect(forgedPlan.status()).toBe(403)
  await other.close()

  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
  await page.goto('/posts')
  await openSections(page)
  await expect(page).toHaveURL(/\/signin$/)

  expect(problems).toEqual([])
})
