import { expect, test } from '@playwright/test'
import sharp from 'sharp'
import { openCards, openSections, setUp, signIn, watchForProblems } from './helpers'

test('uploading a photo gets a draft written for it, which waits for approval', async ({ page }) => {
  const problems = watchForProblems(page)
  await signIn(page, `auto-${Date.now()}@example.com`)
  await setUp(page, 'Elm Florist')

  const jpeg = await sharp({ create: { width: 300, height: 200, channels: 3, background: '#a35' } }).jpeg().toBuffer()
  const choose = async () => {
    await page.getByLabel('Add a photo or short video').setInputFiles({ name: 'roses.jpg', mimeType: 'image/jpeg', buffer: jpeg })
    await page.getByLabel(/I have the right/).check()
    await expect(page.getByLabel('Let the AI write a post about this photo')).toBeChecked()
    await page.getByRole('button', { name: 'Upload' }).click()
  }

  // "204 No Content" leaves the browser on the page, as it is while a slow upload is still on its way.
  await page.route('**/api/photos', (route) => route.fulfill({ status: 204 }))
  await choose()
  await expect(page.getByText('Writing your post')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Upload' })).toBeDisabled()
  await page.unroute('**/api/photos')
  await page.reload()
  await openSections(page)
  await choose()

  await expect(page.getByRole('status')).toHaveText('Photo added and a draft written. Read it under Waiting for you.')
  await openSections(page)
  await expect(page.locator('li.card textarea')).toHaveValue(/\[Sample draft\]/)
  await expect(page.locator('li.card summary .excerpt')).toContainText('[Sample draft]')
  await expect(page.getByRole('button', { name: 'Approve', exact: true })).toBeHidden()
  await openCards(page)
  await expect(page.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(1)

  // The same is shown while the AI writes a box of the table.
  await openSections(page)
  const tomorrow = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric' })
    .format(new Date(Date.now() + 86_400_000))
  await page.getByRole('button', { name: `${tomorrow}, 3pm`, exact: true }).click()
  const popup = page.getByRole('dialog', { name: 'Planned post' })
  await page.route('**/api/plan', (route) => route.fulfill({ status: 204 }))
  await popup.getByRole('button', { name: 'Save' }).click()
  await expect(popup.getByText('Writing your post')).toBeVisible()
  await expect(popup.getByRole('button', { name: 'Save' })).toBeDisabled()
  await page.unroute('**/api/plan')
  await page.reload()
  await openSections(page)
  await page.getByRole('button', { name: `${tomorrow}, 3pm`, exact: true }).click()
  await popup.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('status')).toContainText('Saved in your plan')
  await openSections(page)
  await expect(page.getByRole('button', { name: `${tomorrow}, 3pm, Planned` })).toBeVisible()
  expect(problems).toEqual([])
})
