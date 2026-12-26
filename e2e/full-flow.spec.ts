import { spawn } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import sharp from 'sharp'
import { openCards, openSections, setUp, signIn, watchForProblems } from './helpers'

const SECRET = 'e2e-app-secret'
const fakePage = async () => JSON.parse(await readFile(join(process.env.E2E_DATA_DIR!, 'fake-meta.json'), 'utf8'))

test('connect, draft, approve, publish, reply, and delete the account', async ({ page, request }) => {
  test.setTimeout(240_000)
  const problems = watchForProblems(page)
  const email = `flow-${Date.now()}@example.com`
  await signIn(page, email)
  await setUp(page, 'Maple Barbers')

  const jpeg = await sharp({ create: { width: 300, height: 200, channels: 3, background: '#358' } }).jpeg().toBuffer()
  await page.getByLabel('Add a photo or short video').setInputFiles({ name: 'shop.jpg', mimeType: 'image/jpeg', buffer: jpeg })
  await page.getByLabel(/I have the right/).check()
  await page.getByLabel('Let the AI write a post about this photo').uncheck()
  await page.getByRole('button', { name: 'Upload' }).click()
  await expect(page.getByRole('status')).toHaveText('Photo added.')
  await openSections(page)

  // Stage 2: connect a Page, then publish, edit and delete one post by hand.
  await page.getByRole('link', { name: 'Facebook Page' }).click()
  await page.getByRole('button', { name: 'Connect Facebook Page' }).click()
  await page.getByLabel('Demo Page', { exact: true }).check()
  // A button after a box of choices once lost its color, leaving white words on white.
  await expect(page.getByRole('button', { name: 'Use this Page' })).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await page.getByRole('button', { name: 'Use this Page' }).click()
  await expect(page.getByRole('status')).toHaveText('Your Page is connected.')

  await page.getByRole('link', { name: 'Posts' }).click()
  const addNow = page.locator('section', { has: page.getByRole('heading', { name: 'Add a post now' }) })
  await addNow.getByLabel('Your words, or notes for the AI').fill('A fresh chair is waiting for you.')
  await addNow.getByLabel('Photo or video').selectOption({ index: 1 })
  await expect(addNow.getByLabel('Let the AI write it from my notes')).toBeChecked()
  await addNow.getByLabel('Let the AI write it from my notes').uncheck()
  // The first post is offered today.
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
  await expect(addNow.getByLabel('Date')).toHaveValue(today)
  await addNow.getByRole('button', { name: 'Add draft' }).click()
  await expect(page.getByRole('status')).toContainText('Draft added')
  // With today taken, the next one is offered a later day, and the draft can be moved.
  await openSections(page)
  expect(await addNow.getByLabel('Date').inputValue() > today).toBe(true)
  await openCards(page)
  await expect(page.locator('li.card').getByLabel('Date')).toHaveValue(today)
  await page.getByRole('button', { name: 'Publish now' }).click()
  await expect(page.getByRole('status')).toHaveText('Published to your Page.')
  expect((await fakePage()).posts).toMatchObject([{ message: 'A fresh chair is waiting for you.', photo: true }])

  // Published posts are folded away, and the list opens with a click.
  await page.goto('/posts')
  await expect(page.locator('details.published')).not.toHaveAttribute('open')
  await expect(page.locator('details.published li.card')).toBeHidden()
  await page.locator('details.published > summary').click()
  await openCards(page)
  // Apps may not post into groups, so the owner is given the words and the post to share by hand.
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  const share = page.getByRole('link', { name: 'Share to groups' })
  await expect(share).toHaveAttribute('href', `https://www.facebook.com/${(await fakePage()).posts[0].id}`)
  // Facebook itself is not visited by tests.
  await page.context().route('https://www.facebook.com/**', (route) => route.fulfill({ body: 'facebook' }))
  const opened = page.context().waitForEvent('page')
  await share.click()
  await (await opened).close()
  await expect(page.getByText('Text copied.')).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('A fresh chair is waiting for you.')
  await page.getByLabel('Text on your Page').fill('Two chairs are waiting for you.')
  await page.getByRole('button', { name: 'Update on Facebook' }).click()
  await expect(page.getByRole('status')).toHaveText('Updated on your Page.')
  expect((await fakePage()).posts[0].message).toBe('Two chairs are waiting for you.')
  await openCards(page)
  await page.getByRole('button', { name: 'Delete from Facebook' }).click()
  await expect(page.getByRole('status')).toHaveText('Deleted from your Page.')
  expect((await fakePage()).posts).toHaveLength(0)

  // Stage 3: an unconfirmed price is flagged for the owner; drafts for the week wait for approval.
  await openSections(page)
  await addNow.getByLabel('Your words, or notes for the AI').fill('Haircuts only $9!')
  await expect(addNow.getByLabel('Let the AI write it from my notes')).toBeChecked()
  await addNow.getByLabel('Let the AI write it from my notes').uncheck()
  await addNow.getByRole('button', { name: 'Add draft' }).click()
  await expect(page.getByRole('status')).toContainText('Draft added')
  await openCards(page)
  await expect(page.getByText('Check this before you approve: "$9"')).toBeVisible()
  // Without the tick it is not published.
  await page.getByRole('button', { name: 'Publish now' }).click()
  await expect(page.getByRole('status')).toHaveText('Read the warnings, then tick the box to approve.')
  expect((await fakePage()).posts).toHaveLength(0)
  await page.getByRole('button', { name: 'Remove' }).click()

  await openSections(page)
  await page.getByRole('button', { name: 'Draft the coming week' }).click()
  await expect(page.getByRole('status')).toHaveText('New drafts are ready.')
  // Words changed and approved in one step, without saving first.
  const draft = page.locator('li.card').first()
  const box = draft.getByLabel('Text')
  // Folded up, a card shows the start of the post; a click shows the rest and the buttons.
  await expect(box).toBeHidden()
  await draft.locator('summary').click()
  const words = `My own words. ${'See you soon at the shop. '.repeat(30)}`.trim()
  await box.fill(words)
  expect(await box.evaluate((el) => el.scrollHeight - el.clientHeight), 'the whole draft shows').toBeLessThanOrEqual(1)
  await draft.getByRole('button', { name: 'Approve', exact: true }).click()
  await expect(page.getByRole('status')).toHaveText('Approved.')
  const scheduled = page.locator('section', { has: page.getByRole('heading', { name: 'Approved and scheduled' }) })
  await expect(scheduled.getByLabel('Text')).toHaveValue(words)
  await page.getByRole('button', { name: 'Approve all without warnings' }).click()
  await expect(page.getByRole('heading', { name: 'Approved and scheduled' })).toBeVisible()
  expect((await fakePage()).posts).toHaveLength(0)
  await page.getByRole('button', { name: /Stop posting/ }).click()
  await expect(page.getByRole('status')).toContainText('Posting is stopped')
  await expect(page.getByRole('heading', { name: 'Approved and scheduled' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Start posting again' }).click()
  await expect(page.getByRole('status')).toHaveText('Posting is on again.')

  // Stage 6: a signed message is drafted by the worker; a forged one is refused.
  const body = JSON.stringify({
    object: 'page',
    entry: [{ id: 'page-1', messaging: [{ sender: { id: 'visitor' }, timestamp: Date.now(), message: { mid: `m-${Date.now()}`, text: 'Do you take walk-ins?' } }] }],
  })
  const forged = await request.post('/api/meta/webhook', { data: body, headers: { 'x-hub-signature-256': 'sha256=00' } })
  expect(forged.status()).toBe(403)
  const signature = `sha256=${createHmac('sha256', SECRET).update(body).digest('hex')}`
  const accepted = await request.post('/api/meta/webhook', { data: body, headers: { 'x-hub-signature-256': signature, 'content-type': 'application/json' } })
  expect(accepted.status()).toBe(200)

  const worker = spawn(process.execPath, ['--import', 'tsx', 'src/worker/main.ts'], {
    env: { ...process.env, ...JSON.parse(process.env.E2E_APP_ENV!) },
    stdio: 'inherit',
  })
  try {
    await page.getByRole('link', { name: 'Inbox' }).click()
    await expect(page.getByRole('heading', { name: 'Comments and messages' })).toBeVisible()
    await expect(async () => {
      await page.reload()
      await openSections(page)
      await expect(page.getByLabel('Your reply')).toHaveValue(/follow up/, { timeout: 1000 })
    }).toPass({ timeout: 60_000 })
  } finally {
    worker.kill()
  }
  await page.getByLabel('Your reply').fill('Yes, walk-ins are welcome.')
  await page.getByRole('button', { name: 'Send reply' }).click()
  await expect(page.getByRole('status')).toHaveText('Reply sent.')
  expect((await fakePage()).replies).toEqual([{ to: 'visitor', text: 'Yes, walk-ins are welcome.' }])

  // Privacy: public pages, Meta's deletion callback, then account deletion.
  for (const path of ['/privacy', '/terms', '/manifest.webmanifest', '/icon-192.png']) {
    const response = await request.get(path)
    expect(response.status()).toBe(200)
    expect(response.headers()['x-content-type-options']).toBe('nosniff')
    expect(response.headers()['cross-origin-resource-policy']).toBe('same-origin')
  }
  await page.getByRole('link', { name: 'Billing' }).click()
  await expect(page.getByText('Nothing is charged.')).toBeVisible()

  const payload = Buffer.from(JSON.stringify({ algorithm: 'HMAC-SHA256', user_id: 'fake-user' })).toString('base64url')
  const signed = `${createHmac('sha256', SECRET).update(payload).digest('base64url')}.${payload}`
  const deletion = await request.post('/api/meta/data-deletion', { form: { signed_request: signed } })
  expect(deletion.status()).toBe(200)
  const { url, confirmation_code: code } = await deletion.json()
  await page.goto(url)
  await expect(page.getByText(`Request ${code} was completed`)).toBeVisible()

  await page.goto('/account')
  await page.getByRole('button', { name: 'Delete my account' }).click()
  await expect(page.getByRole('status')).toContainText('Type DELETE')
  await page.getByLabel('Type DELETE to confirm').fill('DELETE')
  await page.getByRole('button', { name: 'Delete my account' }).click()
  await expect(page.getByRole('status')).toHaveText('Your account and its data are deleted.')
  await page.goto('/posts')
  await openSections(page)
  await expect(page).toHaveURL(/\/signin$/)

  expect(problems).toEqual([])
})
