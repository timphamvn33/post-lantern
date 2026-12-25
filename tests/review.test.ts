// One test for each problem the independent review found.
import { randomBytes } from 'node:crypto'
import { mkdtemp, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import sharp from 'sharp'
import { beforeEach, describe, expect, test } from 'vitest'
import { deleteAccount } from '@/account/account'
import { fakeWriter } from '@/ai/fake'
import { WriterError, type Writer } from '@/ai/writer'
import { cancelSubscription, checkoutUrl, handleStripeEvent, type BillingConfig, type StripeApi } from '@/billing/billing'
import type { Db } from '@/db/client'
import { businesses, inboxItems, pageConnections, posts, subscriptions } from '@/db/schema'
import { withTenant, type TenantContext } from '@/db/tenant'
import { parseEnv } from '@/env'
import { addFact } from '@/facts/facts'
import { listInbox, processInbox, receive, sendReply } from '@/inbox/inbox'
import type { Mailer } from '@/mail/mailer'
import { choosePage, disconnect, finishLogin, getConnection, pageAccess } from '@/meta/connect'
import { fakeMeta, type FakeMeta } from '@/meta/fake'
import { addPhoto } from '@/photos/photos'
import { localStorage, type PhotoStorage } from '@/photos/storage'
import { checkPost, type CheckFact } from '@/posts/check'
import { draftSlots } from '@/posts/draft'
import { approveAll, approvePost, createPost, editPost, getPost, listPosts, postVersion, stopPosting } from '@/posts/posts'
import { expirePosts, publishNow, publishPost, type PublishDeps } from '@/posts/publish'
import { runJobs, type JobDeps } from '@/worker/jobs'
import { createTestDb } from '../test/helpers/db'
import { makeBusiness } from '../test/helpers/seed'

const now = new Date('2026-12-24T17:00:00Z')
const later = (ms: number) => new Date(now.getTime() + ms)
const HOUR = 3_600_000

const fact = (f: Partial<CheckFact> & { kind: string; label: string }): CheckFact => ({
  detail: '', amountCents: null, amountOffCents: null, percentOff: null, startsOn: null, endsOn: null, ...f,
})
const facts = [
  fact({ kind: 'price', label: 'Gel manicure', amountCents: 3500 }),
  fact({ kind: 'discount', label: 'Winter offer', percentOff: 10, endsOn: '2027-01-31' }),
  fact({ kind: 'discount', label: 'Loyalty', amountOffCents: 500, endsOn: '2027-01-31' }),
  fact({ kind: 'discount', label: 'Pedicures', percentOff: 40, endsOn: '2026-08-31' }),
  fact({ kind: 'event', label: 'Holiday hours', detail: 'Closed December 25. Free coffee all week', startsOn: '2027-01-02', endsOn: '2027-01-06' }),
]
const business = { hours: '9-7', about: 'We offer free parking and free estimates. Call (555) 123-4567, see rosenails.com' }
const check = (message: string) => checkPost(message, { facts, business, timezone: 'America/New_York', at: now })

describe('fact check: unconfirmed things are caught', () => {
  test.each([
    'Buy 1 get 1 free!', 'Get your second manicure free!', 'Kids eat free.', 'Get 20-percent off', 'A 25-dollar set',
    'Only 99 cents', 'Now 99¢', 'Only 45$', 'Just eighteen dollars', 'Gel manicure $35-90', 'Get 50 pct off', 'A third off everything',
    'Complimentary massage with every set', 'Drinks on the house', 'Two sets for the price of one', 'Huge clearance sale',
    'We are open until 9:30', 'Open 8-10 every day', 'Join us on the 14th', 'Join us 14 February', 'Book at evil.io', 'Call 5559990000',
  ])('%s', (message) => expect(check(message).some((w) => w.level === 'block')).toBe(true))

  test('a right number for the wrong thing is at least flagged', () => {
    expect(check('Everything is 10% off').length).toBeGreaterThan(0)
    expect(check('Pedicure now $35').length).toBeGreaterThan(0)
  })
})

describe('fact check: ordinary posts are not blocked', () => {
  test.each([
    'We offer free parking.', 'Ask about free estimates.', 'Relax in your free time.', 'A stress free and sugar free visit.',
    'Our pedicures are a treat.', 'We are open 9am to 7pm.', 'Closed December 25.', 'See you January 4.',
    'Save up to $5 with Loyalty.', 'Visit https://www.rosenails.com or call 555.123.4567.', 'Try a 3/4 sleeve.',
    'A Gel manicure is $35.',
  ])('%s', (message) => expect(check(message).filter((w) => w.level === 'block')).toEqual([]))
})

let db: Db
let meta: FakeMeta
let storage: PhotoStorage
let dir: string
let deps: PublishDeps
let a: TenantContext
let b: TenantContext

beforeEach(async () => {
  db = await createTestDb()
  meta = fakeMeta(undefined, () => now)
  dir = await mkdtemp(join(tmpdir(), 'fbap-'))
  storage = localStorage(dir)
  deps = { meta, key: randomBytes(32), storage }
  a = await makeBusiness(db, 'a@example.com', { hours: '9-7' })
  b = await makeBusiness(db, 'b@example.com')
})

const connect = async (ctx = a, page = 'page-1') => {
  await finishLogin(db, meta, deps.key, ctx, 'code', 'uri', now)
  return choosePage(db, meta, deps.key, ctx, page, { now })
}
const make = (message = 'Fresh color for the season.', extra: object = {}) =>
  createPost(db, a, { source: 'weekly', message, scheduledAt: now, ...extra }, now)
const row = async (id: string) => (await getPost(db, a, id))!
const mail = () => {
  const sent: string[] = []
  const mailer: Mailer = { sendLoginLink: async () => {}, send: async (_to, subject) => void sent.push(subject) }
  return { sent, mailer }
}
const jobs = (mailer: Mailer, extra: Partial<JobDeps> = {}): JobDeps => ({
  meta, key: deps.key, writer: fakeWriter(), mailer, storage, appUrl: 'http://localhost:3000', log: () => {}, ...extra,
})

describe('approval is for what the owner saw', () => {
  test('a changed post is not approved, and approve all takes only the listed versions', async () => {
    const first = await make()
    const seen = postVersion(first)
    await editPost(db, a, first.id, { message: 'Rewritten words.' }, now)
    expect(await approvePost(db, a, first.id, { version: seen }, now)).toBe('changed')
    const second = await make('Another one.')
    expect(await approveAll(db, a, now, [`${first.id}:${seen}`])).toBe(0)
    expect((await row(second.id)).status).toBe('PENDING_APPROVAL')
    expect(await approveAll(db, a, now, [`${second.id}:${postVersion(second)}`])).toBe(1)
  })

  test('publish now does not tick the warnings box for the owner', async () => {
    await connect()
    const warned = await make('Stop by today!')
    expect(await publishNow(db, deps, a, warned.id, {}, now)).toBe('needs_decision')
    expect(meta.state.posts).toHaveLength(0)
    expect(await publishNow(db, deps, a, warned.id, { acknowledged: true }, now)).toBe('published')
  })
})

describe('timing', () => {
  test('each business is judged by the time it is actually handled', async () => {
    await connect(a, 'page-1')
    await connect(b, 'page-2')
    const offer = { kind: 'discount', label: 'Winter offer', percentOff: 10, endsOn: '2026-12-26' }
    await addFact(db, a, offer)
    await addFact(db, b, offer)
    const saturdayNight = new Date('2026-12-27T04:50:00Z')
    for (const ctx of [a, b]) {
      const post = await createPost(db, ctx, { source: 'now', message: '10% off with our winter offer.', scheduledAt: saturdayNight }, saturdayNight)
      await approvePost(db, ctx, post.id, { acknowledged: true }, saturdayNight)
    }
    let t = saturdayNight.getTime()
    // Every look at the clock takes another 20 minutes.
    await runJobs(db, jobs(mail().mailer, { writer: null }), () => new Date((t += 20 * 60_000) - 20 * 60_000))
    expect(meta.state.posts.length).toBeLessThan(2)
  })

  test('a post that needs attention after its time does not vanish', async () => {
    const post = await make('Words.', { scheduledAt: later(-HOUR) })
    await editPost(db, a, post.id, { message: 'New words.' }, now)
    await expirePosts(db, a, later(60_000))
    expect((await row(post.id)).status).toBe('PENDING_APPROVAL')
  })

  test('held or failed at publishing is emailed to the owner', async () => {
    await connect()
    const post = await make()
    await approvePost(db, a, post.id, {}, now)
    meta.failNext('publishText', 'rejected')
    const { sent, mailer } = mail()
    await runJobs(db, jobs(mailer), now)
    await runJobs(db, jobs(mailer), later(60_000))
    expect(sent.filter((s) => s === 'A post could not be published')).toHaveLength(1)
  })

  test('a failed email is tried again', async () => {
    await connect()
    let tries = 0
    const mailer: Mailer = { sendLoginLink: async () => {}, send: async () => { if (++tries === 1) throw new Error('down') } }
    await runJobs(db, jobs(mailer), now)
    await runJobs(db, jobs(mailer), later(60_000))
    await runJobs(db, jobs(mailer), later(120_000))
    expect(tries).toBe(2)
  })

  test('an AI outage does not use up the day, and the week is caught up', async () => {
    await connect()
    let calls = 0
    const down: Writer = { ...fakeWriter(), write: async () => { calls++; throw new WriterError('unavailable') } }
    const saturday = new Date('2026-12-26T17:00:00Z')
    for (let i = 0; i < 20; i++) await runJobs(db, jobs(mail().mailer, { writer: down }), new Date(saturday.getTime() + i * 30_000))
    expect(calls).toBeLessThanOrEqual(2)
    await runJobs(db, jobs(mail().mailer), new Date('2026-12-28T13:00:00Z'))
    expect((await listPosts(db, a, ['PENDING_APPROVAL'])).length).toBeGreaterThan(0)
  })

  test('a busy Facebook is retried later, not at once', async () => {
    await connect()
    const post = await make()
    await approvePost(db, a, post.id, {}, now)
    meta.failNext('publishText', 'rate')
    expect(await publishPost(db, deps, a, post.id, now)).toBe('retry')
    expect(await publishPost(db, deps, a, post.id, later(30_000))).toBe('skipped')
    expect(await publishPost(db, deps, a, post.id, later(20 * 60_000))).toBe('published')
  })

  test('stopping while a send fails cancels the post', async () => {
    await connect()
    const post = await make()
    await approvePost(db, a, post.id, {}, now)
    const slow = { ...meta, publishText: async () => { await stopPosting(db, a, now); meta.failNext('publishText', 'rate'); return meta.publishText('p', 't', 'm') } }
    await publishPost(db, { ...deps, meta: slow }, a, post.id, now)
    expect((await row(post.id)).status).toBe('CANCELLED')
  })
})

describe('the Facebook connection', () => {
  test('an unreadable token asks to reconnect, and can still be disconnected', async () => {
    await connect()
    expect(await pageAccess(db, randomBytes(32), a)).toBeNull()
    expect((await getConnection(db, a))?.status).toBe('needs_reconnect')
    await disconnect(db, meta, randomBytes(32), a)
    expect(await getConnection(db, a)).toBeNull()
  })

  test('a Page held by a dead connection can be taken by its current admin', async () => {
    await connect(a)
    expect(await connect(b)).toBe('taken')
    await db.update(pageConnections).set({ status: 'needs_reconnect' })
    expect(await connect(b)).toBe('connected')
    expect(await getConnection(db, a)).toBeNull()
  })

  test('switching Page withdraws approvals', async () => {
    await connect()
    const post = await make()
    await approvePost(db, a, post.id, {}, now)
    await connect(a, 'page-2')
    expect((await row(post.id)).status).toBe('PENDING_APPROVAL')
  })
})

describe('inbox', () => {
  const message = { object: 'page', entry: [{ id: 'page-1', messaging: [{ sender: { id: 'u' }, timestamp: now.getTime(), message: { mid: 'm1', text: 'hours?' } }] }] }

  test('a reply sent while the AI was drafting stays sent', async () => {
    await connect()
    await receive(db, message)
    const [item] = await listInbox(db, a)
    const writer: Writer = {
      ...fakeWriter(),
      reply: async () => {
        await sendReply(db, { ...deps, writer: null }, a, item.id, 'Mine', now)
        return { reply: 'Draft', category: 'other', sure: false }
      },
    }
    await processInbox(db, { ...deps, writer }, a, now)
    expect((await listInbox(db, a))[0].status).toBe('sent')
  })

  test('a send that never finished is shown again as unknown', async () => {
    await connect()
    await receive(db, message)
    await db.update(inboxItems).set({ status: 'sending', sentAt: now })
    await processInbox(db, { ...deps, writer: null }, a, later(HOUR))
    expect((await listInbox(db, a))[0].status).toBe('unknown')
  })

  test('no automatic replies while stopped, or with a number nobody confirmed', async () => {
    await connect()
    await db.update(businesses).set({ autoReply: true })
    await receive(db, message)
    const writer: Writer = { ...fakeWriter(), reply: async () => ({ reply: 'We have 12 chairs.', category: 'hours', sure: true }) }
    await processInbox(db, { ...deps, writer }, a, now)
    expect(meta.state.replies).toHaveLength(0)
    await db.update(inboxItems).set({ status: 'new' })
    await stopPosting(db, a, now)
    await processInbox(db, { ...deps, writer: fakeWriter() }, a, now)
    expect(meta.state.replies).toHaveLength(0)
  })
})

describe('billing and deletion', () => {
  const config: BillingConfig = { webhookSecret: 'w', prices: { starter: 's', pro: 'p' } }
  function stripe() {
    const subs = new Map<string, { id: string; customer: string; status: string; businessId: string }>()
    const log: string[] = []
    const full = (id: string) => {
      const s = subs.get(id)!
      return { id, customer: s.customer, status: s.status, metadata: { businessId: s.businessId }, items: { data: [{ price: { id: 's' }, current_period_end: 1 }] } }
    }
    const api = {
      customers: { create: async () => ({ id: 'cus_1' }) },
      checkout: { sessions: {
        create: async () => ({ url: 'u' }),
        list: async () => ({ data: [{ id: 'cs_open' }] }),
        expire: async (id: string) => void log.push(`expire ${id}`),
      } },
      billingPortal: { sessions: { create: async () => ({ url: 'u' }) } },
      subscriptions: {
        retrieve: async (id: string) => full(id),
        list: async () => ({ data: [...subs.keys()].map(full) }),
        cancel: async (id: string) => {
          if (subs.get(id)!.status === 'incomplete_expired') throw new Error('cannot cancel')
          subs.get(id)!.status = 'canceled'
          log.push(`cancel ${id}`)
        },
      },
    } as unknown as StripeApi
    const event = (id: string) => ({ type: 'customer.subscription.updated', data: { object: { id } } }) as never
    return { api, subs, log, event }
  }

  test('checkout remembers the customer, so deletion can cancel before any webhook', async () => {
    const s = stripe()
    await checkoutUrl(db, s.api, config, a, 'starter', 'a@example.com', 'http://localhost:3000')
    expect((await db.select().from(subscriptions))[0].customerId).toBe('cus_1')
    s.subs.set('sub_1', { id: 'sub_1', customer: 'cus_1', status: 'active', businessId: a.businessId })
    expect(await cancelSubscription(db, s.api, a.businessId)).toBe(true)
    expect(s.log).toEqual(['expire cs_open', 'cancel sub_1'])
  })

  test('a second subscription, or one for a deleted account, is cancelled', async () => {
    const s = stripe()
    s.subs.set('sub_1', { id: 'sub_1', customer: 'cus_1', status: 'active', businessId: a.businessId })
    s.subs.set('sub_2', { id: 'sub_2', customer: 'cus_1', status: 'active', businessId: a.businessId })
    s.subs.set('sub_3', { id: 'sub_3', customer: 'cus_9', status: 'active', businessId: '00000000-0000-4000-8000-000000000000' })
    for (const id of ['sub_1', 'sub_2', 'sub_3']) await handleStripeEvent(db, s.api, config, s.event(id))
    expect(s.log).toEqual(['cancel sub_2', 'cancel sub_3'])
  })

  test('an already ended subscription does not block deletion', async () => {
    const s = stripe()
    s.subs.set('sub_1', { id: 'sub_1', customer: 'cus_1', status: 'incomplete_expired', businessId: a.businessId })
    await handleStripeEvent(db, s.api, config, s.event('sub_1'))
    expect(await cancelSubscription(db, s.api, a.businessId)).toBe(true)
  })

  test('deleting removes the whole photo folder, and is refused if a paid plan cannot be reached', async () => {
    const jpeg = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#321' } }).jpeg().toBuffer()
    await addPhoto(db, storage, a, { data: jpeg, rightsConfirmed: true })
    await db.insert(subscriptions).values({ businessId: a.businessId, customerId: 'c', subscriptionId: 's', status: 'active' })
    expect(await deleteAccount(db, { meta, key: deps.key, storage }, a)).toBe('billing')
    await db.update(subscriptions).set({ status: 'canceled' })
    expect(await deleteAccount(db, { meta, key: deps.key, storage }, a)).toBe('deleted')
    expect(await readdir(dir)).not.toContain(a.businessId)
  })
})

describe('smaller findings', () => {
  test('half-configured billing stops the app instead of making it free', () => {
    expect(() => parseEnv({ DATABASE_URL: 'x', APP_URL: 'http://localhost:3000', STRIPE_SECRET_KEY: 'k' })).toThrow(/STRIPE/)
  })
  test('database errors do not carry the text that was being saved', async () => {
    const error = await withTenant(db, a, (tx) =>
      tx.insert(posts).values({ businessId: b.businessId, source: 'now', message: 'private words', scheduledAt: now }),
    ).catch((e: unknown) => e as Error)
    expect(String((error as Error).message) + String((error as Error).cause ?? '')).not.toContain('private words')
  })
  test('drafting again does not pass the weekly limit', async () => {
    const slots = [28, 29, 30].map((d) => ({ key: `2026-12-${d}`, at: new Date(`2026-12-${d}T15:00:00Z`) }))
    await draftSlots(db, { writer: fakeWriter(), storage }, a, { slots: slots.slice(0, 2), limit: 2 }, now)
    await draftSlots(db, { writer: fakeWriter(), storage }, a, { slots, limit: 2 }, now)
    expect(await listPosts(db, a, ['PENDING_APPROVAL'])).toHaveLength(2)
    expect((await db.select().from(posts).where(eq(posts.businessId, a.businessId))).every((p) => p.weekStart === '2026-12-28')).toBe(true)
  })
})
