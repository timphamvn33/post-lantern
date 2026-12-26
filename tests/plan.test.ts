import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, test } from 'vitest'
import { fakeWriter } from '@/ai/fake'
import { WriterError } from '@/ai/writer'
import type { Db } from '@/db/client'
import { posts } from '@/db/schema'
import type { TenantContext } from '@/db/tenant'
import { localStorage, type PhotoStorage } from '@/photos/storage'
import { approvePlanned, claimStale, movePlanned, planWindow, reminders, savePlanned, sendPlan, setAutoApprove, weekCounts, writePlanned } from '@/posts/plan'
import { approvePost, cancelPost, editPost, getPost, listPosts, movedTo } from '@/posts/posts'
import { expirePosts } from '@/posts/publish'
import { createTestDb } from '../test/helpers/db'
import { makeBusiness } from '../test/helpers/seed'

// Monday 2026-12-28, 08:30 in New York.
const now = new Date('2026-12-28T13:30:00Z')
let db: Db
let storage: PhotoStorage
let a: TenantContext

beforeEach(async () => {
  db = await createTestDb()
  storage = localStorage(await mkdtemp(join(tmpdir(), 'fbap-')))
  a = await makeBusiness(db, 'a@example.com')
})

type Input = Parameters<typeof savePlanned>[3]
const save = (input: Partial<Input> = {}, limit?: number) =>
  savePlanned(db, { writer: fakeWriter(), storage }, a, { date: '2026-12-29', time: '09:00', days: 7, text: 'Fresh bread from our oven', useAi: false, ...input }, { limit }, now)
const planned = async (input: Partial<Input> = {}) => {
  const result = await save(input)
  if (!result.ok) throw new Error(result.reason)
  return result.post
}
const send = (offDates: string[] = [], days = 7) => sendPlan(db, a, { days, offDates }, now)
const status = async (id: string) => (await getPost(db, a, id))!.status

describe('the period', () => {
  test('starts today in the business time zone', () => {
    const days = planWindow('America/New_York', 14, new Date('2026-12-29T03:00:00Z'))
    expect(days).toHaveLength(14)
    expect(days[0]).toBe('2026-12-28')
    expect(days[13]).toBe('2027-01-10')
  })
})

describe('filling a box', () => {
  test('saves a planned post that is not yet waiting or approvable', async () => {
    const post = await planned()
    expect(post).toMatchObject({ status: 'DRAFT', source: 'plan', scheduledAt: new Date('2026-12-29T14:00:00Z') })
    expect(await approvePost(db, a, post.id, {}, now)).toBe('not_found')
  })

  test.each([
    ['a date before the period', { date: '2026-12-27' }, 'window'],
    ['a date after the period', { date: '2027-01-04' }, 'window'],
    ['a time gone by', { date: '2026-12-28', time: '08:00' }, 'past'],
    ['no words and no AI', { text: ' ' }, 'empty'],
    ['a time that does not exist', { time: '25:00' }, 'time'],
    ['a length the table does not have', { days: 400 }, 'window'],
  ])('refuses %s', async (_name, input, reason) => {
    expect(await save(input)).toEqual({ ok: false, reason })
  })

  test('takes one post per hour', async () => {
    await planned()
    expect(await save({ time: '09:45' })).toEqual({ ok: false, reason: 'taken' })
  })

  test('an emptied box can be filled again', async () => {
    const post = await planned()
    await cancelPost(db, a, post.id)
    expect((await planned({ text: 'Second try' })).id).not.toBe(post.id)
  })

  test('the box of a post that is gone takes new words', async () => {
    const post = await planned()
    await db.update(posts).set({ status: 'DELETED' }).where(eq(posts.id, post.id))
    expect(await planned({ text: 'Brand new words' })).toMatchObject({ status: 'DRAFT', message: 'Brand new words' })
    const other = await planned({ date: '2026-12-30' })
    await db.update(posts).set({ status: 'DELETED' }).where(eq(posts.message, 'Brand new words'))
    expect(await planned({ id: other.id, date: '2026-12-29' })).toMatchObject({ id: other.id })
  })

  test('editing keeps it planned and can move it, freeing the old box', async () => {
    const post = await planned()
    const moved = await planned({ id: post.id, date: '2026-12-30', time: '15:00', text: 'New words' })
    expect(moved).toMatchObject({ id: post.id, status: 'DRAFT', message: 'New words', scheduledAt: new Date('2026-12-30T20:00:00Z') })
    expect((await planned({ text: 'Another' })).id).not.toBe(post.id)
  })

  test('the weekly limit counts Monday to Sunday', async () => {
    expect((await save({}, 1)).ok).toBe(true)
    expect(await save({ date: '2026-12-30' }, 1)).toEqual({ ok: false, reason: 'week_full' })
    expect((await save({ date: '2027-01-02' }, 2)).ok).toBe(true)
    expect(await weekCounts(db, a, now)).toEqual({ '2026-12-28': 2 })
  })
})

describe('sending the plan', () => {
  test('moves ticked days to waiting and leaves unticked ones planned', async () => {
    const one = await planned()
    const two = await planned({ date: '2026-12-30' })
    expect(await send(['2026-12-30'])).toEqual({ sent: 1, approved: 0, unready: 0 })
    expect(await status(one.id)).toBe('PENDING_APPROVAL')
    expect(await status(two.id)).toBe('DRAFT')
  })

  test('sends only what the period shows', async () => {
    const later = await planned({ date: '2027-01-08', days: 14 })
    expect(await send([], 7)).toEqual({ sent: 0, approved: 0, unready: 0 })
    expect(await status(later.id)).toBe('DRAFT')
  })

  test('with "without asking" on, clean posts are approved and doubtful ones wait', async () => {
    await setAutoApprove(db, a, true)
    const clean = await planned()
    const doubtful = await planned({ date: '2026-12-30', text: 'Loaves only $1!' })
    expect(await send()).toEqual({ sent: 2, approved: 1, unready: 0 })
    expect(await status(clean.id)).toBe('APPROVED')
    expect(await status(doubtful.id)).toBe('PENDING_APPROVAL')
  })

  test('editing a sent post needs approval again', async () => {
    const post = await planned()
    await send()
    await approvePost(db, a, post.id, {}, now)
    await planned({ id: post.id, text: 'Changed' })
    expect(await status(post.id)).toBe('PENDING_APPROVAL')
  })
})

describe('time', () => {
  test('a post that was not sent or approved expires at its time', async () => {
    const draft = await planned()
    const sent = await planned({ date: '2026-12-30' })
    await send(['2026-12-29'])
    await expirePosts(db, a, new Date('2026-12-30T14:01:00Z'))
    expect(await status(draft.id)).toBe('EXPIRED')
    expect(await status(sent.id)).toBe('EXPIRED')
  })

  test('moving only the day keeps the time of day', async () => {
    const post = await planned({ time: '17:30' })
    expect(await movedTo(db, a, post, '2027-01-02', now)).toEqual(new Date('2027-01-02T22:30:00Z'))
    await editPost(db, a, post.id, { message: post.message, scheduledAt: new Date('2027-01-02T22:30:00Z') }, now)
    expect((await planned({ time: '17:00', text: 'Old box is free' })).id).not.toBe(post.id)
  })

  test('tells what is due within a day', async () => {
    await planned({ date: '2026-12-28', time: '19:00' })
    await planned({ date: '2026-12-31' })
    await setAutoApprove(db, a, true)
    const due = await reminders(db, a, now)
    expect(due.waiting).toHaveLength(1)
    expect(due.going).toHaveLength(0)
    await send()
    expect((await reminders(db, a, now)).going).toHaveLength(1)
    expect(await listPosts(db, a, ['APPROVED'])).toHaveLength(2)
  })
})

const write = (id: string, writer = fakeWriter()) => writePlanned(db, { writer, storage }, a, id, now)
const broken = { ...fakeWriter(), write: async (): Promise<never> => { throw new WriterError('unavailable') } }

describe('the AI writes after the box is saved', () => {
  test('saves at once, then fills in the words', async () => {
    const post = await planned({ useAi: true, text: '' })
    expect(post).toMatchObject({ status: 'DRAFT', message: '', writingAt: now })
    await write(post.id)
    const done = (await getPost(db, a, post.id))!
    expect(done).toMatchObject({ status: 'DRAFT', writingAt: null, error: null })
    expect(done.message).not.toBe('')
  })

  test('a post still being written is not sent', async () => {
    const post = await planned({ useAi: true })
    expect(await send()).toEqual({ sent: 0, approved: 0, unready: 1 })
    expect(await status(post.id)).toBe('DRAFT')
  })

  test('a failure keeps the notes, says so, and is not sent until saved again', async () => {
    const post = await planned({ useAi: true, text: 'about the bread' })
    await write(post.id, broken)
    expect(await getPost(db, a, post.id)).toMatchObject({ message: 'about the bread', writingAt: null, error: expect.stringContaining('AI') })
    expect(await send()).toEqual({ sent: 0, approved: 0, unready: 1 })
    await planned({ id: post.id, text: 'My own words' })
    expect(await send()).toEqual({ sent: 1, approved: 0, unready: 0 })
  })

  test('a sent post being rewritten cannot be approved meanwhile', async () => {
    const post = await planned()
    await send()
    await approvePost(db, a, post.id, {}, now)
    await planned({ id: post.id, useAi: true })
    expect(await status(post.id)).toBe('PENDING_APPROVAL')
    expect(await approvePost(db, a, post.id, {}, now)).toBe('changed')
  })

  test('a removed post is not brought back', async () => {
    const post = await planned({ useAi: true })
    await cancelPost(db, a, post.id)
    await write(post.id)
    expect(await status(post.id)).toBe('CANCELLED')
  })

  test('one left unwritten is picked up again, by one worker only', async () => {
    const post = await planned({ useAi: true })
    expect(await claimStale(db, a, now)).toEqual([])
    const later = new Date(now.getTime() + 4 * 60_000)
    expect(await claimStale(db, a, later)).toEqual([post.id])
    expect(await claimStale(db, a, later)).toEqual([])
  })
})

describe('dragging a box', () => {
  const move = (id: string, date: string, hour: number) => movePlanned(db, a, { id, date, hour, days: 7 }, {}, now)

  test('takes the hour it is dropped on and keeps the minutes', async () => {
    const post = await planned({ time: '09:30' })
    expect((await move(post.id, '2026-12-31', 15)).ok).toBe(true)
    expect(await getPost(db, a, post.id)).toMatchObject({ status: 'DRAFT', message: post.message, scheduledAt: new Date('2026-12-31T20:30:00Z') })
  })

  test('dropped on the hour now running, goes out in a few minutes', async () => {
    const post = await planned()
    await move(post.id, '2026-12-28', 8)
    expect((await getPost(db, a, post.id))!.scheduledAt).toEqual(new Date('2026-12-28T13:35:00Z'))
  })

  test('is refused on a full hour, a past one, or for an approved post', async () => {
    const one = await planned()
    await planned({ date: '2026-12-30' })
    expect(await move(one.id, '2026-12-30', 9)).toEqual({ ok: false, reason: 'taken' })
    expect(await move(one.id, '2026-12-28', 7)).toEqual({ ok: false, reason: 'past' })
    await send()
    await approvePost(db, a, one.id, {}, now)
    expect(await move(one.id, '2026-12-31', 9)).toEqual({ ok: false, reason: 'not_found' })
  })
})

describe('approving from the day table', () => {
  const sent = async () => {
    const post = await planned()
    await send()
    return (await getPost(db, a, post.id))!
  }
  const approve = (post: { id: string; message: string }, change: Partial<Parameters<typeof approvePlanned>[2]> = {}) =>
    approvePlanned(db, a, { id: post.id, date: '2026-12-29', time: '09:00', days: 7, text: post.message, photoId: null, ...change }, {}, now)

  test('approves it as it is', async () => {
    const post = await sent()
    expect(await approve(post)).toBe('approved')
    expect(await status(post.id)).toBe('APPROVED')
  })

  test('takes a new time and new words with the approval', async () => {
    const post = await sent()
    expect(await approve(post, { date: '2026-12-31', time: '15:30', text: 'Other words' })).toBe('approved')
    expect(await getPost(db, a, post.id)).toMatchObject({ status: 'APPROVED', message: 'Other words', scheduledAt: new Date('2026-12-31T20:30:00Z') })
  })

  test('asks again when the change raises a new warning', async () => {
    const post = await sent()
    expect(await approve(post, { text: 'Loaves only $1!', acknowledged: true })).toBe('needs_decision')
    expect(await status(post.id)).toBe('PENDING_APPROVAL')
  })

  test('refuses a post that changed since it was opened, or a full hour', async () => {
    const post = await sent()
    expect(await approve(post, { version: 'stale' })).toBe('changed')
    await planned({ date: '2026-12-30' })
    expect(await approve(post, { date: '2026-12-30' })).toBe('plan_taken')
    expect(await status(post.id)).toBe('PENDING_APPROVAL')
  })

  test('a time with seconds in it does not count as moved', async () => {
    const post = await sent()
    await db.update(posts).set({ scheduledAt: new Date('2026-12-28T13:30:40Z') }).where(eq(posts.id, post.id))
    expect(await approve(post, { date: '2026-12-28', time: '08:30' })).toBe('approved')
  })
})
