import { randomBytes } from 'node:crypto'
import { mkdtemp, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { beforeEach, describe, expect, test } from 'vitest'
import { deleteAccount, deleteFacebookData, purgeExpired, setAiConsent, signOutEverywhere } from '@/account/account'
import { requestLogin } from '@/auth/login'
import { startSession, getSessionUser } from '@/auth/session'
import { hasConsent } from '@/business/consent'
import type { Db } from '@/db/client'
import { auditLogs, businesses, consents, dataDeletions, inboxItems, loginTokens, pageConnections, photos, posts, rateEvents, sessions, users } from '@/db/schema'
import { withTenant, type TenantContext } from '@/db/tenant'
import { choosePage, finishLogin } from '@/meta/connect'
import { fakeMeta, type FakeMeta } from '@/meta/fake'
import { addPhoto } from '@/photos/photos'
import { localStorage, type PhotoStorage } from '@/photos/storage'
import { createPost } from '@/posts/posts'
import { createTestDb } from '../test/helpers/db'
import { makeBusiness } from '../test/helpers/seed'

const key = randomBytes(32)
const now = new Date('2026-12-24T17:00:00Z')
let db: Db
let meta: FakeMeta
let storage: PhotoStorage
let dir: string
let a: TenantContext
let b: TenantContext

beforeEach(async () => {
  db = await createTestDb()
  meta = fakeMeta()
  dir = await mkdtemp(join(tmpdir(), 'fbap-'))
  storage = localStorage(dir)
  a = await makeBusiness(db, 'a@example.com')
  b = await makeBusiness(db, 'b@example.com')
  for (const [ctx, page] of [[a, 'page-1'], [b, 'page-2']] as const) {
    await finishLogin(db, meta, key, ctx, 'code', 'uri', now)
    await choosePage(db, meta, key, ctx, page, { now })
    const jpeg = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#321' } }).jpeg().toBuffer()
    await addPhoto(db, storage, ctx, { data: jpeg, rightsConfirmed: true })
    await createPost(db, ctx, { source: 'now', message: 'Hello.', scheduledAt: now }, now)
    await withTenant(db, ctx, (tx) =>
      tx.insert(inboxItems).values({ businessId: ctx.businessId, kind: 'comment', externalId: page, senderId: 's', body: 'b', receivedAt: now }),
    )
    await startSession(db, ctx.userId, now)
  }
})

const files = async (ctx: TenantContext) => readdir(join(dir, ctx.businessId)).catch(() => [])

describe('deleting an account', () => {
  test('removes everything of that business, and nothing of another', async () => {
    await requestLogin(db, { sendLoginLink: async () => {}, send: async () => {} }, { email: 'a@example.com', ip: '1', appUrl: 'http://localhost:3000' }, now)
    expect(await deleteAccount(db, { meta, key, storage }, a)).toBe('deleted')
    for (const table of [businesses, pageConnections, photos, posts, inboxItems, auditLogs]) {
      const rows = await db.select().from(table)
      expect(rows.every((r) => ('businessId' in r ? r.businessId : r.id) === b.businessId)).toBe(true)
      expect(rows.length).toBeGreaterThan(0)
    }
    expect((await db.select().from(users)).map((u) => u.email)).toEqual(['b@example.com'])
    expect((await db.select().from(sessions)).map((s) => s.userId)).toEqual([b.userId])
    expect(await db.select().from(loginTokens)).toHaveLength(0)
    expect(await files(a)).toHaveLength(0)
    expect(await files(b)).toHaveLength(1)
  })

  test('is refused while a subscription cannot be cancelled', async () => {
    const result = await deleteAccount(db, { meta, key, storage, cancelSubscription: async () => false }, a)
    expect(result).toBe('billing')
    expect(await db.select().from(users)).toHaveLength(2)
  })
})

describe('privacy controls', () => {
  test('a Facebook data deletion request removes what came from Facebook and leaves a receipt', async () => {
    const code = await deleteFacebookData(db, 'fake-user')
    expect(code).toMatch(/^[a-z0-9]{16}$/)
    expect(await db.select().from(pageConnections)).toHaveLength(0)
    expect(await db.select().from(inboxItems)).toHaveLength(0)
    expect((await db.select().from(dataDeletions)).map((d) => d.code)).toEqual([code])
    expect(await db.select().from(businesses)).toHaveLength(2)
  })

  test('consent can be withdrawn and given again', async () => {
    await setAiConsent(db, a, false)
    expect(await hasConsent(db, a, 'ai_processing')).toBe(false)
    expect(await hasConsent(db, b, 'ai_processing')).toBe(true)
    await setAiConsent(db, a, true)
    expect(await hasConsent(db, a, 'ai_processing')).toBe(true)
  })

  test('sign out everywhere ends every session of that person only', async () => {
    const token = await startSession(db, a.userId, now)
    await signOutEverywhere(db, a.userId)
    expect(await getSessionUser(db, token, now)).toBeNull()
    expect(await db.select().from(sessions)).toHaveLength(1)
  })

  test('old sign-in records, which hold email addresses, are purged', async () => {
    await requestLogin(db, { sendLoginLink: async () => {}, send: async () => {} }, { email: 'a@example.com', ip: '1', appUrl: 'http://localhost:3000' }, now)
    await purgeExpired(db, now)
    expect(await db.select().from(loginTokens)).toHaveLength(1)
    await purgeExpired(db, new Date(now.getTime() + 40 * 86_400_000))
    expect(await db.select().from(loginTokens)).toHaveLength(0)
    expect(await db.select().from(sessions)).toHaveLength(0)
    expect(await db.select().from(rateEvents)).toHaveLength(0)
  })
})

test('agreement given to an earlier AI provider does not count', async () => {
  await setAiConsent(db, a, false)
  await withTenant(db, a, (tx) => tx.insert(consents).values({ businessId: a.businessId, kind: 'ai_processing', version: '2026-12-24' }))
  expect(await hasConsent(db, a, 'ai_processing')).toBe(false)
  await setAiConsent(db, a, true)
  expect(await hasConsent(db, a, 'ai_processing')).toBe(true)
})
