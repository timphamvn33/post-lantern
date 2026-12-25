import { expect, test, type Page } from '@playwright/test'
import { setUp, signIn, watchForProblems } from './helpers'

const PAGES = ['/posts', '/inbox', '/connect', '/settings', '/facts', '/photos', '/billing', '/account']
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true })
}

test('pages spread out on a big screen and fit a small phone', async ({ page }) => {
  const problems = watchForProblems(page)
  await signIn(page, `wide-${Date.now()}@example.com`)
  await setUp(page, 'Maple Barbers and Family Grooming')
  await page.goto('/facts')
  await page.getByLabel('Name').fill('A very long offer name for the whole family on weekends')
  await page.getByLabel('Price in dollars').fill('25')
  await page.getByRole('button', { name: 'Add' }).click()
  await page.goto('/posts')
  await page.getByRole('button', { name: 'Draft the coming week' }).click()
  await expect(page.getByRole('status')).toHaveText('New drafts are ready.')

  await page.setViewportSize({ width: 1440, height: 900 })
  for (const path of PAGES) {
    await page.goto(path)
    await shot(page, `wide${path.replace('/', '-')}`)
    expect((await page.locator('main').boundingBox())!.width, path).toBeGreaterThan(1200)
  }
  await page.goto('/posts')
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
