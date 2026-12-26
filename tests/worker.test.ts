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

describe('the worker', () => {
  test('a whole week: check-in, drafts, one review email, approval, publishing', async () => {
    await connect()
    await runJobs(db, deps, thursday)
    await runJobs(db, deps, thursday)
    expect(subjects()).toEqual(['Anything new next week?'])
    expect(await waiting()).toHaveLength(0)

    await runJobs(db, deps, saturday)
    await runJobs(db, deps, saturday)
    expect(subjects()).toEqual(['Anything new next week?', 'Your posts are ready to review'])
    expect(await waiting()).toHaveLength(3)
    expect(meta.state.posts).toHaveLength(0)

    await approveAll(db, a, saturday)
    await runJobs(db, deps, monday)
    await runJobs(db, deps, monday)
    expect(meta.state.posts).toHaveLength(1)
  })

  test('reminds once, then lets an unapproved draft expire', async () => {
    await connect()
    await runJobs(db, deps, saturday)
    sent = []
    await runJobs(db, deps, new Date('2026-12-27T16:00:00Z'))
    await runJobs(db, deps, new Date('2026-12-27T18:00:00Z'))
    expect(subjects()).toEqual(['Your posts are waiting for approval'])
    await runJobs(db, deps, monday)
    expect(await listPosts(db, a, ['EXPIRED'])).toHaveLength(1)
    expect(meta.state.posts).toHaveLength(0)
  })

  test('drafts nothing without a connected Page or while stopped', async () => {
    await runJobs(db, deps, saturday)
    expect(await waiting()).toHaveLength(0)
    await connect()
    await stopPosting(db, a)
    await runJobs(db, deps, saturday)
    expect(await waiting()).toHaveLength(0)
    expect(sent).toHaveLength(0)
  })

  test('one business failing does not stop the others', async () => {
    await connect()
    const b = await makeBusiness(db, 'b@example.com')
    await finishLogin(db, meta, key, b, 'code', 'uri', thursday)
    await choosePage(db, meta, key, b, 'page-2', { now: thursday })
    const allowed = async (ctx: TenantContext) => {
      if (ctx.businessId === a.businessId) throw new Error('boom a@example.com')
      return true
    }
    const errors: string[] = []
    await runJobs(db, { ...deps, log: (l) => errors.push(l), allowed }, saturday)
    expect((await waiting()).length + (await listPosts(db, b, ['PENDING_APPROVAL'])).length).toBe(3)
    expect(errors.join()).not.toContain('@')
  })

  test('a plan that does not allow it gets no drafts', async () => {
    await connect()
    await runJobs(db, { ...deps, allowed: async () => false }, saturday)
    expect(await waiting()).toHaveLength(0)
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
