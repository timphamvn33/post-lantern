import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, type Page } from '@playwright/test'

export async function signInLink(email: string): Promise<string> {
  const outbox = join(process.env.E2E_DATA_DIR!, 'outbox')
  for (let attempt = 0; attempt < 50; attempt++) {
    for (const file of await readdir(outbox).catch(() => [])) {
      const mail = JSON.parse(await readFile(join(outbox, file), 'utf8'))
      if (mail.to === email && mail.url) return mail.url
    }
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new Error('No sign-in email')
}

export async function signIn(page: Page, email: string) {
  await page.goto('/signin')
  await page.getByLabel('Email').fill(email)
  await page.getByRole('button', { name: 'Email me a link' }).click()
  // A development server opens the link straight away; a production one says to check email.
  await page.waitForURL(/status=sent|\/signin\/confirm/)
  if (page.url().includes('status=sent')) {
    await expect(page.getByRole('status')).toHaveText('Check your email for a sign-in link.')
  }
  const link = await signInLink(email)
  // Opening the link, as an email scanner would, must not use it up.
  await page.goto(link)
  await page.goto(link)
  await expect(page.getByText(email)).toBeVisible()
  // Many people double-click.
  await page.getByRole('button', { name: 'Sign in' }).dblclick()
  await expect(page.getByRole('heading', { name: 'Set up your business' })).toBeVisible()
}

export async function setUp(page: Page, name: string) {
  await page.getByLabel('Business name').fill(name)
  await page.getByLabel(/I agree that my business details/).check()
  await page.getByLabel(/My business is not in/).check()
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('heading', { name: 'Posts planned', exact: true })).toBeVisible()
  await openSections(page)
}

export function watchForProblems(page: Page): string[] {
  const problems: string[] = []
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(m.text().slice(0, 900))
  })
  page.on('pageerror', (e) => problems.push(e.message.slice(0, 900)))
  return problems
}

/** Parts of the Posts page fold away: open them all, as an owner does by clicking their titles. */
export async function openSections(page: Page) {
  // Once the page is ready it may reopen what was open before, so wait for that first.
  await page.waitForLoadState('networkidle')
  for (const section of await page.locator('details.fold').all()) {
    await expect(async () => {
      if ((await section.getAttribute('open')) === null) await section.locator(':scope > summary').click({ timeout: 2000 })
      await expect(section).toHaveAttribute('open', '', { timeout: 2000 })
    }).toPass()
  }
}

/** Posts are listed folded up: open every card, as an owner does by clicking it. */
export async function openCards(page: Page) {
  const closed = page.locator('li.card details:not([open]) > summary')
  while (await closed.count()) await closed.first().click()
}
