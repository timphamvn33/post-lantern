import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { beforeEach, describe, expect, test } from 'vitest'
import { setAiConsent } from '@/account/account'
import { fakeIllustrator, fakeWriter } from '@/ai/fake'
import { PictureError, type Illustrator } from '@/ai/picture'
import type { Db } from '@/db/client'
import type { TenantContext } from '@/db/tenant'
import { addPhoto, listPhotos } from '@/photos/photos'
import { localStorage, type PhotoStorage } from '@/photos/storage'
import { draftSlots, slotsBetween } from '@/posts/draft'
import { draftHolidays, HOLIDAYS, newPicture, nextDate, setHolidays, upcoming } from '@/posts/holidays'
import { approvePost, cancelPost, getPost, listPosts } from '@/posts/posts'
import { createTestDb } from '../test/helpers/db'
import { makeBusiness } from '../test/helpers/seed'

// Friday 2026-12-25, noon in New York. New Year's Day is seven days away.
const now = new Date('2026-12-25T17:00:00Z')
let db: Db
let storage: PhotoStorage
let a: TenantContext

beforeEach(async () => {
  db = await createTestDb()
  storage = localStorage(await mkdtemp(join(tmpdir(), 'fbap-')))
  a = await makeBusiness(db, 'a@example.com')
})

const run = (illustrator: Illustrator = fakeIllustrator(), at = now) =>
  draftHolidays(db, { writer: fakeWriter(), illustrator, storage }, a, at)
const drafts = () => listPosts(db, a, ['PENDING_APPROVAL', 'HELD'])
const broken: Illustrator = { picture: async () => { throw new PictureError() } }

test('works out the date of each holiday', () => {
  const on = (id: string, today: string) => nextDate(HOLIDAYS.find((h) => h.id === id)!, today)
  expect(on('new_year', '2026-12-25')).toBe('2027-01-01')
  expect(on('christmas', '2026-12-25')).toBe('2026-12-25')
  expect(on('mothers_day', '2027-01-01')).toBe('2027-05-09')
  expect(on('fathers_day', '2027-01-01')).toBe('2027-06-20')
  expect(on('labor_day', '2027-01-01')).toBe('2027-09-06')
  expect(on('thanksgiving', '2027-01-01')).toBe('2027-11-25')
})

test('a holiday whose posting time has gone by is shown for next year', () => {
  const christmas = HOLIDAYS.find((h) => h.id === 'christmas')!
  const business = { timezone: 'America/New_York', postingTime: '10:00' }
  expect(upcoming(christmas, business, new Date('2026-12-25T14:00:00Z')).date).toBe('2026-12-25')
  expect(upcoming(christmas, business, now).date).toBe('2027-12-25')
})

describe('holiday drafts', () => {
  test('one is made for a ticked holiday within a week, with a picture, and waits for approval', async () => {
    await setHolidays(db, a, ['new_year', 'valentines'])
    expect(await run()).toEqual({ created: 1, problem: null })
    const [post] = await drafts()
    expect(post).toMatchObject({ source: 'holiday', slotKey: 'holiday:new_year:2027', status: 'PENDING_APPROVAL', approvedAt: null })
    expect(post.scheduledAt.toISOString()).toBe('2027-01-01T15:00:00.000Z')
    expect(post.message).toContain('New Year')
    expect((await listPhotos(db, a)).find((p) => p.id === post.photoId)).toMatchObject({ generated: true })
  })

  test('is made once, and not again after the owner removes it', async () => {
    await setHolidays(db, a, ['new_year'])
    await run()
    expect(await run()).toEqual({ created: 0, problem: null })
    await cancelPost(db, a, (await drafts())[0].id)
    expect(await run()).toEqual({ created: 0, problem: null })
  })

  test('nothing is made without a tick, or for a time that has passed', async () => {
    expect(await run()).toEqual({ created: 0, problem: null })
    await setHolidays(db, a, ['christmas'])
    expect(await run()).toEqual({ created: 0, problem: null })
  })

  test('ignores names that are not holidays', async () => {
    await setHolidays(db, a, ['new_year', 'nonsense'])
    expect(await run()).toEqual({ created: 1, problem: null })
  })

  test('nothing goes to the AI without consent', async () => {
    await setHolidays(db, a, ['new_year'])
    await setAiConsent(db, a, false)
    expect(await run(broken)).toEqual({ created: 0, problem: 'no_consent' })
  })

  test('no draft is left behind when the picture cannot be made', async () => {
    await setHolidays(db, a, ['new_year'])
    expect(await run(broken)).toEqual({ created: 0, problem: 'picture' })
    expect(await drafts()).toEqual([])
    expect(await run()).toEqual({ created: 1, problem: null })
  })

  test('its picture is never used for a weekly post', async () => {
    await setHolidays(db, a, ['new_year'])
    await run()
    const slots = slotsBetween({ timezone: 'America/New_York', postingDays: [1], postingTime: '10:00' }, '2027-03-08', 7)
    await draftSlots(db, { writer: fakeWriter(), storage }, a, { slots }, now)
    expect((await drafts()).find((p) => p.source === 'weekly')!.photoId).toBeNull()
  })
})

describe('a new picture', () => {
  test('replaces the old one and needs approval again', async () => {
    await setHolidays(db, a, ['new_year'])
    await run()
    const [post] = await drafts()
    expect(await approvePost(db, a, post.id, {}, now)).toBe('approved')
    expect(await newPicture(db, { illustrator: fakeIllustrator(), storage }, a, post.id, now)).toBe(true)
    const changed = (await getPost(db, a, post.id))!
    expect(changed.status).toBe('PENDING_APPROVAL')
    expect(changed.photoId).not.toBe(post.photoId)
    expect((await listPhotos(db, a)).map((p) => p.id)).toEqual([changed.photoId])
  })

  test('is only for holiday posts', async () => {
    const jpeg = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#123' } }).jpeg().toBuffer()
    await addPhoto(db, storage, a, { data: jpeg, rightsConfirmed: true })
    const slots = slotsBetween({ timezone: 'America/New_York', postingDays: [1], postingTime: '10:00' }, '2026-12-28', 7)
    await draftSlots(db, { writer: fakeWriter(), storage }, a, { slots }, now)
    expect(await newPicture(db, { illustrator: fakeIllustrator(), storage }, a, (await drafts())[0].id, now)).toBe(false)
  })
})
