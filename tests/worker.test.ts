import { randomBytes } from 'node:crypto'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, test } from 'vitest'
import { fakeIllustrator, fakeWriter } from '@/ai/fake'
import { PictureError } from '@/ai/picture'
import type { Db } from '@/db/client'
import type { TenantContext } from '@/db/tenant'
import type { Mailer } from '@/mail/mailer'
import { choosePage, finishLogin } from '@/meta/connect'
import { fakeMeta, type FakeMeta } from '@/meta/fake'
import { localStorage } from '@/photos/storage'
import { setHolidays } from '@/posts/holidays'
import { savePlanned, sendPlan, setAutoApprove } from '@/posts/plan'
import { approveAll, listPosts, stopPosting } from '@/posts/posts'
import { runJobs, type JobDeps } from '@/worker/jobs'
import { createTestDb } from '../test/helpers/db'
import { makeBusiness } from '../test/helpers/seed'

// New York: Thursday 24th, Saturday 26th, and Monday 28th at 10:05.
const thursday = new Date('2026-12-24T17:00:00Z')
const saturday = new Date('2026-12-26T17:00:00Z')
const monday = new Date('2026-12-28T15:05:00Z')
let db: Db
let meta: FakeMeta
let a: TenantContext
let deps: JobDeps
let sent: { to: string; subject: string }[]
const key = randomBytes(32)

beforeEach(async () => {
  db = await createTestDb()
  meta = fakeMeta(undefined, () => monday)
  sent = []
  const mailer: Mailer = {
    sendLoginLink: async () => {},
    send: async (to, subject) => void sent.push({ to, subject }),
  }
  deps = {
    meta, key, writer: fakeWriter(), mailer,
    storage: localStorage(await mkdtemp(join(tmpdir(), 'fbap-'))), appUrl: 'http://localhost:3000',
  }
  a = await makeBusiness(db, 'a@example.com')
})

const connect = async () => {
  await finishLogin(db, meta, key, a, 'code', 'uri', thursday)
  await choosePage(db, meta, key, a, 'page-1', { now: thursday })
}
const subjects = () => sent.map((m) => m.subject)
const waiting = () => listPosts(db, a, ['PENDING_APPROVAL'])

// A planned post for Monday at 10am, sent and waiting for approval since Saturday.
const sendOne = async (ctx = a, date = '2026-12-28') => {
  const input = { date, time: '10:00', days: 7, text: 'Come and see us', useAi: false }
  const saved = await savePlanned(db, { writer: null, storage: deps.storage }, ctx, input, {}, saturday)
  if (!saved.ok) throw new Error(saved.reason)
  await sendPlan(db, ctx, { days: 7, offDates: [] }, saturday)
}
const sunday = new Date('2026-12-27T16:00:00Z')

describe('the worker', () => {
  test('writes nothing by itself', async () => {
    await connect()
    for (const day of [thursday, saturday, monday]) await runJobs(db, deps, day)
    expect(await waiting()).toHaveLength(0)
    expect(sent).toHaveLength(0)
  })

  test('publishes an approved planned post at its time, once', async () => {
    await connect()
    await sendOne()
    await approveAll(db, a, saturday)
    await runJobs(db, deps, saturday)
    expect(meta.state.posts).toHaveLength(0)
    await runJobs(db, deps, monday)
    await runJobs(db, deps, monday)
    expect(meta.state.posts).toHaveLength(1)
  })

  test('reminds once the day before, then lets an unapproved post expire', async () => {
    await connect()
    await sendOne()
    await runJobs(db, deps, saturday)
    expect(sent).toHaveLength(0)
    await runJobs(db, deps, sunday)
    await runJobs(db, deps, new Date('2026-12-27T18:00:00Z'))
    expect(subjects()).toEqual(['Your posts are waiting for approval'])
    await runJobs(db, deps, monday)
    expect(await listPosts(db, a, ['EXPIRED'])).toHaveLength(1)
    expect(meta.state.posts).toHaveLength(0)
  })

  test('when posting without asking, says the day before what will go out', async () => {
    await connect()
    await setAutoApprove(db, a, true)
    await sendOne()
    await runJobs(db, deps, sunday)
    await runJobs(db, deps, sunday)
    expect(subjects()).toEqual(['Posts go out in the next day'])
  })

  test('sends no reminder while stopped', async () => {
    await connect()
    await sendOne()
    await stopPosting(db, a)
    await runJobs(db, deps, sunday)
    expect(sent).toHaveLength(0)
  })

  test('one business failing does not stop the others', async () => {
    await connect()
    const b = await makeBusiness(db, 'b@example.com')
    await finishLogin(db, meta, key, b, 'code', 'uri', thursday)
    await choosePage(db, meta, key, b, 'page-2', { now: thursday })
    await sendOne(a)
    await sendOne(b)
    const allowed = async (ctx: TenantContext) => {
      if (ctx.businessId === a.businessId) throw new Error('boom a@example.com')
      return true
    }
    const errors: string[] = []
    await runJobs(db, { ...deps, log: (l) => errors.push(l), allowed }, sunday)
    expect(sent.map((m) => m.to)).toEqual(['b@example.com'])
    expect(errors.join()).not.toContain('@')
  })

  test('a plan that does not allow it gets no reminders', async () => {
    await connect()
    await sendOne()
    await runJobs(db, { ...deps, allowed: async () => false }, sunday)
    expect(sent).toHaveLength(0)
  })
})

describe('holiday posts', () => {
  test('the worker drafts a ticked holiday that is near, and tells the owner once', async () => {
    await connect()
    await setHolidays(db, a, ['new_year'])
    const withPictures = { ...deps, illustrator: fakeIllustrator() }
    await runJobs(db, withPictures, saturday)
    await runJobs(db, withPictures, saturday)
    expect((await waiting()).filter((p) => p.source === 'holiday')).toHaveLength(1)
    expect(subjects().filter((s) => s === 'Your holiday post is ready to review')).toHaveLength(1)
    expect(meta.state.posts).toHaveLength(0)
  })

  test('says so when the picture cannot be made', async () => {
    await connect()
    await setHolidays(db, a, ['new_year'])
    const broken = { picture: async () => { throw new PictureError() } }
    await runJobs(db, { ...deps, illustrator: broken, log: () => {} }, saturday)
    expect(subjects()).toContain('A holiday post could not be made')
  })
})
