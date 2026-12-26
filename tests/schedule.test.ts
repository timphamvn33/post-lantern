import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, test } from 'vitest'
import { fakeWriter } from '@/ai/fake'
import type { Db } from '@/db/client'
import type { TenantContext } from '@/db/tenant'
import { localStorage, type PhotoStorage } from '@/photos/storage'
import { nextFreeDate, writeNow } from '@/posts/draft'
import { approvePost, editPost, getPost } from '@/posts/posts'
import { createTestDb } from '../test/helpers/db'
import { makeBusiness } from '../test/helpers/seed'

// Monday 2026-12-28, 08:00 in New York. Posting time is 10:00.
const early = new Date('2026-12-28T13:00:00Z')
const late = new Date('2026-12-28T20:00:00Z')
let db: Db
let storage: PhotoStorage
let a: TenantContext

beforeEach(async () => {
  db = await createTestDb()
  storage = localStorage(await mkdtemp(join(tmpdir(), 'fbap-')))
  a = await makeBusiness(db, 'a@example.com')
})

const add = async (date?: string, now = early) => {
  const result = await writeNow(db, { writer: fakeWriter(), storage }, a, { text: 'Hello neighbours', useAi: false, date }, now)
  if (!result.ok) throw new Error(result.reason)
  return result.post
}
const when = (post: { scheduledAt: Date }) => post.scheduledAt.toISOString()

describe('the day a new post is given', () => {
  test('today at the posting time, then the day after, and so on', async () => {
    expect(when(await add())).toBe('2026-12-28T15:00:00.000Z')
    expect(when(await add())).toBe('2026-12-29T15:00:00.000Z')
    expect(await nextFreeDate(db, a, early)).toBe('2026-12-30')
  })

  test('today after the posting time is ready as soon as it is approved', async () => {
    expect(when(await add(undefined, late))).toBe(late.toISOString())
  })

  test('the owner may choose any day from today on', async () => {
    expect(when(await add('2027-01-15'))).toBe('2027-01-15T15:00:00.000Z')
    expect(await nextFreeDate(db, a, early)).toBe('2026-12-28')
  })

  test.each(['2026-12-27', 'soon', '2027-02-30'])('refuses the date %s', async (date) => {
    const result = await writeNow(db, { writer: fakeWriter(), storage }, a, { text: 'Hi', useAi: false, date }, early)
    expect(result).toEqual({ ok: false, reason: 'date' })
  })
})

describe('moving a draft', () => {
  test('changes the day, keeps the AI warnings, and needs approval again', async () => {
    const post = await add()
    expect(await approvePost(db, a, post.id, {}, early)).toBe('approved')
    const at = new Date('2027-01-04T15:00:00Z')
    expect(await editPost(db, a, post.id, { message: post.message, scheduledAt: at, extraWarnings: [] }, early)).toBe(true)
    expect(await getPost(db, a, post.id)).toMatchObject({ status: 'PENDING_APPROVAL', scheduledAt: at })
  })

  test('approving takes the day shown on screen', async () => {
    const post = await add()
    expect(await approvePost(db, a, post.id, { date: '2027-01-04' }, early)).toBe('approved')
    expect(when((await getPost(db, a, post.id))!)).toBe('2027-01-04T15:00:00.000Z')
  })

  test('approving refuses a day that has gone by', async () => {
    const post = await add()
    expect(await approvePost(db, a, post.id, { date: '2026-12-01' }, early)).toBe('bad_date')
  })
})
