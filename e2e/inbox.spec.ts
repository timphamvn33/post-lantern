import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { setUp, signIn, watchForProblems } from './helpers'

const file = () => join(process.env.E2E_DATA_DIR!, 'fake-meta.json')
const fakePage = async () => JSON.parse(await readFile(file(), 'utf8'))
/** As if someone wrote on the Page. */
async function someoneWrites(kind: 'comments' | 'messages', entry: Record<string, string>) {
  const state = await fakePage()
  state[kind] = [...(state[kind] ?? []), { ...entry, at: new Date().toISOString() }]
  await writeFile(file(), JSON.stringify(state))
}
/** The browser tests share one pretend Facebook. */
const repliesTo = async (id: string) =>
  ((await fakePage()).replies as { to: string; text: string }[]).filter((r) => r.to === id).map((r) => r.text)
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true })
}

test('a comment reaches the bell, and its reply goes out only when approved', async ({ page }) => {
  const problems = watchForProblems(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page, `inbox-${Date.now()}@example.com`)
  await setUp(page, 'Maple Barbers')
  await page.goto('/connect')
  await page.getByRole('button', { name: 'Connect Facebook Page' }).click()
  // The other tests may hold the first pretend Page, so this one takes the second.
  await page.getByLabel('Second Demo Page').check()
  await page.getByRole('button', { name: 'Use this Page' }).click()
  await expect(page.getByRole('status')).toContainText('Your Page is connected')

  await page.getByRole('link', { name: 'Comments/Messages' }).click()
  await expect(page.getByRole('heading', { name: 'Comments and messages' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Notifications, 0 waiting' })).toBeVisible()

  await someoneWrites('comments', { id: 'c-1', postId: 'page-2_9', text: 'Do you take walk-ins?', senderId: 'u1', senderName: 'Sam Lee' })
  await someoneWrites('messages', { id: 'm-1', thread: 't1', text: 'Are you open Sunday?', senderId: 'u2', senderName: 'Alex' })
  await page.getByRole('button', { name: 'Check now' }).click()
  await expect(page.getByRole('status')).toHaveText('Checked your Page.')

  const bell = page.getByRole('button', { name: 'Notifications, 2 waiting' })
  await expect(bell).toBeVisible()
  await expect(page).toHaveTitle(/^\(2\) /)
  await bell.click()
  await expect(page.locator('#alerts')).toContainText('Comment from Sam Lee')
  await shot(page, 'wide-bell')
  await page.locator('#alerts').getByRole('link', { name: /Sam Lee/ }).click()
  await expect(page.locator('#alerts')).toBeHidden()

  // Drafted, and nothing sent yet.
  const card = page.locator('li.card', { hasText: 'Do you take walk-ins?' })
  await expect(card.getByLabel('Your reply')).toHaveValue(/follow up/)
  expect(await repliesTo('c-1')).toEqual([])
  await shot(page, 'wide-inbox')

  await page.setViewportSize({ width: 360, height: 740 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
  await shot(page, 'phone-inbox')
  await page.getByRole('button', { name: 'Notifications, 2 waiting' }).click()
  await shot(page, 'phone-bell')
  await page.keyboard.press('Escape')

  await card.getByLabel('Your reply').fill('Yes, walk-ins are welcome.')
  await card.getByRole('button', { name: 'Approve and send' }).click()
  await expect(page.getByRole('status')).toHaveText('Reply sent.')
  expect(await repliesTo('c-1')).toEqual(['Yes, walk-ins are welcome.'])
  await expect(page.getByRole('button', { name: 'Notifications, 1 waiting' })).toBeVisible()

  await page.getByRole('button', { name: 'Write with AI again' }).click()
  await expect(page.getByRole('status')).toContainText('Written again')
  await page.getByRole('button', { name: 'Dismiss' }).click()
  await expect(page.getByRole('button', { name: 'Notifications, 0 waiting' })).toBeVisible()
  expect(problems).toEqual([])
})
