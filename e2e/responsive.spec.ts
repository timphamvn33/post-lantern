import { expect, test, type Page } from '@playwright/test'
import { openSections, setUp, signIn, watchForProblems } from './helpers'

const PAGES = ['/posts', '/inbox', '/connect', '/billing', '/account']
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true })
}

test('pages spread out on a big screen and fit a small phone', async ({ page }) => {
  const problems = watchForProblems(page)
  await signIn(page, `wide-${Date.now()}@example.com`)
  await setUp(page, 'Maple Barbers and Family Grooming')
  await page.goto('/posts')
  await openSections(page)
  // Two posts for tomorrow, so there are cards to lay out.
  const tomorrow = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric' })
    .format(new Date(Date.now() + 86_400_000))
  for (const hour of ['9am', '11am']) {
    await page.getByRole('button', { name: `${tomorrow}, ${hour}`, exact: true }).click()
    await page.getByLabel('Let the AI write it').uncheck()
    await page.getByLabel('Your words, or notes for the AI').fill('Come and see us this week.')
    await page.getByRole('button', { name: 'Save', exact: true }).last().click()
    await expect(page.getByRole('status')).toContainText('Saved in your plan')
    // The first save's message is still up during the second, so wait for the pop-up and the refresh too.
    await expect(page.getByRole('dialog', { name: 'Planned post' })).toBeHidden()
    await page.waitForLoadState('networkidle')
    await openSections(page)
  }
  await page.getByRole('button', { name: 'Send the plan' }).click()
  await expect(page.getByRole('status')).toContainText('Your plan is under Approve and schedule')
  await openSections(page)

  await page.setViewportSize({ width: 1440, height: 900 })
  for (const path of PAGES) {
    await page.goto(path)
    await shot(page, `wide${path.replace('/', '-')}`)
    expect((await page.locator('main').boundingBox())!.width, path).toBeGreaterThan(1200)
  }
  await page.goto('/posts')
  await openSections(page)
  const [first, second] = await page.locator('ul.cards > li').all()
  expect((await second.boundingBox())!.y, 'drafts sit side by side').toBe((await first.boundingBox())!.y)

  await page.setViewportSize({ width: 320, height: 640 })
  for (const path of ['/', ...PAGES, '/privacy']) {
    await page.goto(path)
    await shot(page, `phone${path.replace('/', '-')}`)
    expect(await sideways(page), path).toBeLessThanOrEqual(0)
  }
  expect(problems).toEqual([])
})

test('on a small screen the menu opens from the right and closes again', async ({ page }) => {
  const problems = watchForProblems(page)
  await signIn(page, `menu-${Date.now()}@example.com`)
  await setUp(page, 'Maple Barbers')

  const open = page.getByRole('button', { name: 'Open menu' })
  const billing = page.getByRole('link', { name: 'Billing' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(billing).toBeVisible()
  await expect(open).toBeHidden()

  await page.setViewportSize({ width: 375, height: 700 })
  await expect(billing).toBeHidden()
  await open.click()
  await expect(billing).toBeVisible()
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
  await expect.poll(async () => {
    const box = (await page.locator('#menu').boundingBox())!
    return box.x > 0 && Math.round(box.x + box.width) === 375
  }).toBe(true)
  await shot(page, 'phone-menu')

  await page.getByRole('button', { name: 'Close menu' }).click()
  await expect(billing).toBeHidden()
  await open.click()
  await page.keyboard.press('Escape')
  await expect(billing).toBeHidden()
  await open.click()
  await page.mouse.click(10, 350)
  await expect(billing).toBeHidden()

  await open.click()
  await billing.click()
  await expect(page.getByRole('heading', { name: 'Billing' })).toBeVisible()
  await expect(billing).toBeHidden()
  // Choosing the page you are on closes it too.
  await open.click()
  await billing.click()
  await expect(billing).toBeHidden()
  expect(problems).toEqual([])
})
