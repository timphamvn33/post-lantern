import { mkdtemp, readdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, expect, test } from 'vitest'
import { consumeLogin, peekLogin, requestLogin } from '@/auth/login'
import { endSession, getSessionUser } from '@/auth/session'
import type { Db } from '@/db/client'
import { loginTokens, sessions, users } from '@/db/schema'
import { devMailer, type Mailer } from '@/mail/mailer'
import { createTestDb } from '../test/helpers/db'

const APP = 'http://localhost:3000'
const T0 = new Date('2026-12-24T12:00:00Z')
const after = (ms: number) => new Date(T0.getTime() + ms)
const MIN = 60_000
const DAY = 24 * 60 * MIN

let db: Db
let links: { to: string; url: string }[]
let mailer: Mailer

beforeEach(async () => {
  db = await createTestDb()
  links = []
  mailer = { send: async () => {}, sendLoginLink: async (to, url) => void links.push({ to, url }) }
})

async function linkFor(email: string, ip = '10.0.0.1', now = T0): Promise<string> {
  expect(await requestLogin(db, mailer, { email, ip, appUrl: APP }, now)).toEqual({ ok: true })
  return new URL(links.at(-1)!.url).searchParams.get('token')!
}

test('the link points at the confirm page', async () => {
  await linkFor('a@x.com')
  expect(links[0].url.startsWith(`${APP}/signin/confirm?token=`)).toBe(true)
})

test('link signs in once', async () => {
  const token = await linkFor('a@x.com')
  expect(await consumeLogin(db, token, T0)).not.toBeNull()
  expect(await consumeLogin(db, token, T0)).toBeNull()
})

test('link expires after 15 minutes', async () => {
  const token = await linkFor('a@x.com')
  expect(await consumeLogin(db, token, after(15 * MIN + 1000))).toBeNull()
})

test('two simultaneous uses give one session', async () => {
  const token = await linkFor('a@x.com')
  const results = await Promise.all([consumeLogin(db, token, T0), consumeLogin(db, token, T0)])
  expect(results.filter(Boolean)).toHaveLength(1)
})

test('raw tokens are never stored', async () => {
  const token = await linkFor('a@x.com')
  const result = (await consumeLogin(db, token, T0))!
  const stored = JSON.stringify([await db.select().from(loginTokens), await db.select().from(sessions)])
  expect(stored).not.toContain(token)
  expect(stored).not.toContain(result.sessionToken)
})

test('6th request for one email is rate limited, and allowed again after 15 minutes', async () => {
  for (let i = 0; i < 5; i++) await linkFor('a@x.com')
  const again = await requestLogin(db, mailer, { email: 'A@x.com', ip: '10.0.0.2', appUrl: APP }, T0)
  expect(again).toEqual({ ok: false, reason: 'rate_limited' })
  expect(links).toHaveLength(5)
  await linkFor('a@x.com', '10.0.0.1', after(15 * MIN + 1000))
})

test('21st request from one address in an hour is rate limited', async () => {
  for (let i = 0; i < 20; i++) await linkFor(`p${i}@x.com`)
  const again = await requestLogin(db, mailer, { email: 'z@x.com', ip: '10.0.0.1', appUrl: APP }, T0)
  expect(again).toEqual({ ok: false, reason: 'rate_limited' })
})

test('a bad email is refused and nothing is sent', async () => {
  const result = await requestLogin(db, mailer, { email: 'nope', ip: '1', appUrl: APP }, T0)
  expect(result).toEqual({ ok: false, reason: 'invalid_email' })
  expect(links).toHaveLength(0)
})

test('email is case-insensitive: one user', async () => {
  const first = await consumeLogin(db, await linkFor('A@x.com'), T0)
  const second = await consumeLogin(db, await linkFor('  a@X.com '), T0)
  expect(second!.userId).toBe(first!.userId)
  expect(await db.select().from(users)).toHaveLength(1)
})

test('session works for 30 days, then expires', async () => {
  const { userId, sessionToken } = (await consumeLogin(db, await linkFor('a@x.com'), T0))!
  expect(await getSessionUser(db, sessionToken, after(30 * DAY - 1000))).toEqual({ userId })
  expect(await getSessionUser(db, sessionToken, after(30 * DAY + 1000))).toBeNull()
})

test('ended session returns null', async () => {
  const { sessionToken } = (await consumeLogin(db, await linkFor('a@x.com'), T0))!
  await endSession(db, sessionToken)
  expect(await getSessionUser(db, sessionToken, T0)).toBeNull()
})

test('development mailer writes the link to the outbox', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'fbap-'))
  await devMailer(dir, () => {}).sendLoginLink('a@x.com', `${APP}/signin/confirm?token=t`)
  const [file] = await readdir(join(dir, 'outbox'))
  expect(JSON.parse(await readFile(join(dir, 'outbox', file), 'utf8')).url).toContain('token=t')
})

test('a link shows its email without being used, until it is used or expires', async () => {
  const token = await linkFor('a@x.com')
  expect(await peekLogin(db, token, T0)).toBe('a@x.com')
  expect(await peekLogin(db, token, after(15 * MIN + 1000))).toBeNull()
  expect(await consumeLogin(db, token, T0)).not.toBeNull()
  expect(await peekLogin(db, token, T0)).toBeNull()
})
