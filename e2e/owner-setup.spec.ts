import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import sharp from 'sharp'

async function signInLink(email: string): Promise<string> {
  const outbox = join(process.env.E2E_DATA_DIR!, 'outbox')
  for (let attempt = 0; attempt < 50; attempt++) {
    for (const file of await readdir(outbox).catch(() => [])) {
      const mail = JSON.parse(await readFile(join(outbox, file), 'utf8'))
      if (mail.to === email) return mail.url
    }
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new Error('No sign-in email')
}

async function signIn(page: Page, email: string) {
  await page.goto('/signin')
  await page.getByLabel('Email').fill(email)
  await page.getByRole('button', { name: 'Email me a link' }).click()
  await expect(page.getByRole('status')).toHaveText('Check your email for a sign-in link.')
  const link = await signInLink(email)
  // Opening the link, as an email scanner would, must not use it up.
  await page.goto(link)
  await page.goto(link)
  await expect(page.getByText(email)).toBeVisible()
  // Many people double-click.
  await page.getByRole('button', { name: 'Sign in' }).dblclick()
  await expect(page.getByRole('heading', { name: 'Set up your business' })).toBeVisible()
}

async function setUp(page: Page, name: string) {
  await page.getByLabel('Business name').fill(name)
  await page.getByLabel(/I agree that my business details/).check()
  await page.getByLabel(/My business is not in/).check()
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('heading', { name: 'Your business' })).toBeVisible()
}

test('an owner sets up a business, and another cannot see its photo', async ({ page, browser }) => {
  const problems: string[] = []
  page.on('console', (m) => { if (m.type() === 'error') { problems.push(m.text()); console.log('BROWSER', m.text().slice(0, 900)) } })
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message.slice(0, 900)))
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
