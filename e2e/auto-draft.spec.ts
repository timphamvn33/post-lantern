import { expect, test } from '@playwright/test'
import sharp from 'sharp'
import { setUp, signIn, watchForProblems } from './helpers'

test('uploading a photo gets a draft written for it, which waits for approval', async ({ page }) => {
  const problems = watchForProblems(page)
  await signIn(page, `auto-${Date.now()}@example.com`)
  await setUp(page, 'Elm Florist')

  const jpeg = await sharp({ create: { width: 300, height: 200, channels: 3, background: '#a35' } }).jpeg().toBuffer()
  await page.getByLabel('Add a photo or short video').setInputFiles({ name: 'roses.jpg', mimeType: 'image/jpeg', buffer: jpeg })
  await page.getByLabel(/I have the right/).check()
  await expect(page.getByLabel('Let the AI write a post about this photo')).toBeChecked()
  await page.getByRole('button', { name: 'Upload' }).click()

  await expect(page.getByRole('status')).toHaveText('Photo added and a draft written. Read it under Waiting for you.')
  await expect(page.locator('li.card textarea')).toHaveValue(/\[Sample draft\]/)
  await expect(page.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(1)
  expect(problems).toEqual([])
})
