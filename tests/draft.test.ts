import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { beforeEach, describe, expect, test } from 'vitest'
import { setAiConsent } from '@/account/account'
import { fakeWriter } from '@/ai/fake'
import { WriterError, type Writer } from '@/ai/writer'
import type { Db } from '@/db/client'
import { consents } from '@/db/schema'
import type { TenantContext } from '@/db/tenant'
import { addFact } from '@/facts/facts'
import { addPhoto } from '@/photos/photos'
import { localStorage, type PhotoStorage } from '@/photos/storage'
import { draftSlots, rewritePost, slotsBetween, writeNow, zonedToUtc } from '@/posts/draft'
import { listPosts, stopPosting } from '@/posts/posts'
import { createTestDb } from '../test/helpers/db'
import { makeBusiness } from '../test/helpers/seed'

// Thursday 2026-12-24. The following week is Monday 28th to Sunday 3rd.
const now = new Date('2026-12-24T17:00:00Z')
let db: Db
let storage: PhotoStorage
let a: TenantContext
let writer: Writer

beforeEach(async () => {
  db = await createTestDb()
  storage = localStorage(await mkdtemp(join(tmpdir(), 'fbap-')))
  a = await makeBusiness(db, 'a@example.com', { topics: ['nail care', 'seasonal colors'] })
  writer = fakeWriter()
})

const jpeg = (color: string) => sharp({ create: { width: 20, height: 20, channels: 3, background: color } }).jpeg().toBuffer()
const slots = () => slotsBetween({ timezone: 'America/New_York', postingDays: [1, 3, 5], postingTime: '10:00' }, '2026-12-28', 7)
const draft = (w: Writer = writer) => draftSlots(db, { writer: w, storage }, a, { slots: slots() }, now)
const drafts = () => listPosts(db, a, ['PENDING_APPROVAL', 'HELD'])

describe('times', () => {
  test('converts local posting times, across daylight saving', () => {
    expect(zonedToUtc('2026-12-28', '10:00', 'America/New_York').toISOString()).toBe('2026-12-28T15:00:00.000Z')
    expect(zonedToUtc('2027-07-01', '10:00', 'America/New_York').toISOString()).toBe('2027-07-01T14:00:00.000Z')
    expect(zonedToUtc('2027-07-01', '10:00', 'America/Phoenix').toISOString()).toBe('2027-07-01T17:00:00.000Z')
  })
  test('a week has a slot on each posting day', () => {
    expect(slots().map((s) => s.key)).toEqual(['2026-12-28', '2026-12-30', '2027-01-01'])
  })
})

describe('why the AI will not write', () => {
  const ask = () => writeNow(db, { writer, storage }, a, { text: 'fall colors', useAi: true }, now)

  test('says the owner has not agreed', async () => {
    await setAiConsent(db, a, false)
    expect(await ask()).toEqual({ ok: false, reason: 'no_consent' })
  })

  test('says the day limit is used up', async () => {
    await setAiConsent(db, a, true)
    for (let i = 0; i < 40; i++) await ask()
    expect(await ask()).toEqual({ ok: false, reason: 'ai_limit' })
  })
})

describe('drafting a week', () => {
  test('makes one draft per slot, once, and nothing is approved', async () => {
    expect(await draft()).toEqual({ created: 3, failed: 0 })
    expect(await draft()).toEqual({ created: 0, failed: 0 })
    const rows = await drafts()
    expect(rows).toHaveLength(3)
    expect(rows.every((p) => p.status === 'PENDING_APPROVAL' && p.approvedAt === null)).toBe(true)
  })

  test('uses each photo once', async () => {
    for (const color of ['#100', '#010']) await addPhoto(db, storage, a, { data: await jpeg(color), rightsConfirmed: true })
    await draft()
    const used = (await drafts()).map((p) => p.photoId)
    expect(used.filter(Boolean)).toHaveLength(2)
    expect(new Set(used.filter(Boolean)).size).toBe(2)
    expect(used[2]).toBeNull()
  })

  test('a past time is not drafted', async () => {
    const result = await draftSlots(db, { writer, storage }, a, { slots: [{ key: '2026-12-21', at: new Date('2026-12-21T15:00:00Z') }] }, now)
    expect(result.created).toBe(0)
  })

  test('sends nothing to the AI without consent', async () => {
    let calls = 0
    await db.update(consents).set({ revokedAt: now })
    await draft({ ...writer, write: async (r) => { calls++; return writer.write(r) } })
    expect(calls).toBe(0)
  })

  test('does nothing while posting is stopped', async () => {
    await stopPosting(db, a, now)
    expect((await draft()).created).toBe(0)
  })

  test('the writer only sees offers that are running on that day', async () => {
    await addFact(db, a, { kind: 'discount', label: 'Old offer', percentOff: 30, endsOn: '2026-12-01' })
    await addFact(db, a, { kind: 'price', label: 'Manicure', amountCents: 2500 })
    const seen: string[][] = []
    await draft({ ...writer, write: async (r) => { seen.push(r.facts.map((f) => f.label)); return writer.write(r) } })
    expect(seen).toEqual([['Manicure'], ['Manicure'], ['Manicure']])
  })

  test('an invented price, an unmatched claim and a face are all flagged', async () => {
    await addPhoto(db, storage, a, { data: await jpeg('#111'), rightsConfirmed: true })
    await draft({
      ...writer,
      write: async () => ({ message: 'Manicures only $1 this month.' }),
      review: async () => ({ claims: [{ quote: 'award winning', factNumber: null, support: 'none' }], faces: true, children: false }),
    })
    const [first] = await drafts()
    expect(first.status).toBe('PENDING_APPROVAL')
    expect(first.warnings.every((w) => w.level === 'warn')).toBe(true)
    expect(first.warnings.map((w) => w.code).sort()).toEqual(['claim', 'photo', 'price'])
  })

  test('an AI failure leaves no post behind and is counted', async () => {
    const broken: Writer = { ...writer, write: async () => { throw new WriterError('refused') } }
    expect(await draft(broken)).toEqual({ created: 0, failed: 3 })
    expect(await drafts()).toHaveLength(0)
  })
})

describe('one post', () => {
  test('the owner writes it, and the same checks apply', async () => {
    const post = await writeNow(db, { writer, storage }, a, { text: 'Closing early, sale $5!', useAi: false }, now)
    expect(post.ok && post.post.warnings.some((w) => w.code === 'price' && w.level === 'warn')).toBe(true)
  })
  test('rewriting removes approval and writes new text', async () => {
    const post = await writeNow(db, { writer, storage }, a, { text: 'First words.', useAi: false }, now)
    if (!post.ok) throw new Error('not created')
    expect(await rewritePost(db, { writer: { ...writer, write: async () => ({ message: 'Second words.' }) }, storage }, a, post.post.id, now)).toBe(true)
    const [row] = await drafts()
    expect(row.message).toBe('Second words.')
    expect(row.approvedAt).toBeNull()
  })
})
