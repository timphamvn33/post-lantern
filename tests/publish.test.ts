import { randomBytes } from 'node:crypto'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import sharp from 'sharp'
import { beforeEach, describe, expect, test } from 'vitest'
import type { Db } from '@/db/client'
import { pageConnections, posts } from '@/db/schema'
import type { TenantContext } from '@/db/tenant'
import { addFact, deleteFact } from '@/facts/facts'
import { choosePage, finishLogin } from '@/meta/connect'
import { fakeMeta, type FakeMeta } from '@/meta/fake'
import { addPhoto, deletePhoto } from '@/photos/photos'
import { localStorage, type PhotoStorage } from '@/photos/storage'
import { usedFacts } from '@/posts/check'
import { approveAll, approvePost, cancelPost, createPost, editPost, getPost, startPosting, stopPosting } from '@/posts/posts'
import { editPublished, expirePosts, publishNow, publishPost, recoverUnknown, removePublished, type PublishDeps } from '@/posts/publish'
import { createTestDb } from '../test/helpers/db'
import { makeBusiness } from '../test/helpers/seed'

const now = new Date('2026-12-24T17:00:00Z')
const later = (ms: number) => new Date(now.getTime() + ms)
const HOUR = 3_600_000
let db: Db
let meta: FakeMeta
let storage: PhotoStorage
let deps: PublishDeps
let a: TenantContext
let b: TenantContext

beforeEach(async () => {
  db = await createTestDb()
  meta = fakeMeta(undefined, () => now)
  storage = localStorage(await mkdtemp(join(tmpdir(), 'fbap-')))
  deps = { meta, key: randomBytes(32), storage }
  a = await makeBusiness(db, 'a@example.com')
  b = await makeBusiness(db, 'b@example.com')
  await finishLogin(db, meta, deps.key, a, 'code', 'uri', now)
  await choosePage(db, meta, deps.key, a, 'page-1', { now })
})

const make = async (message = 'Fresh color for the season.', extra: object = {}) =>
  createPost(db, a, { source: 'weekly', message, scheduledAt: now, ...extra }, now)
const approved = async (message?: string, extra?: object) => {
  const post = await make(message, extra)
  expect(await approvePost(db, a, post.id, {}, now)).toBe('approved')
  return post
}
const status = async (id: string) => (await getPost(db, a, id))!.status
const publish = (id: string, at = now) => publishPost(db, deps, a, id, at)

describe('approval', () => {
  test('nothing unapproved is published', async () => {
    const post = await make()
    expect(await status(post.id)).toBe('PENDING_APPROVAL')
    expect(await publish(post.id)).toBe('skipped')
    expect(meta.state.posts).toHaveLength(0)
  })

  // There is no page for confirming prices, so the owner has to be able to stand behind one.
  test('an unconfirmed price waits for the owner to say they checked it', async () => {
    const post = await make('Gel manicures are $30.')
    expect(await status(post.id)).toBe('PENDING_APPROVAL')
    expect((await getPost(db, a, post.id))!.warnings).toMatchObject([{ level: 'warn', code: 'price' }])
    expect(await approvePost(db, a, post.id, {}, now)).toBe('needs_decision')
    expect(await publish(post.id)).toBe('skipped')
    expect(await approvePost(db, a, post.id, { acknowledged: true }, now)).toBe('approved')
    expect(await publish(post.id)).toBe('published')
  })

  test('approving with changed words approves those words', async () => {
    const post = await make('Fresh color for the season.')
    expect(await approvePost(db, a, post.id, { message: 'Fresh color for spring.' }, now)).toBe('approved')
    expect(await getPost(db, a, post.id)).toMatchObject({ status: 'APPROVED', message: 'Fresh color for spring.' })
  })

  test('a tick given for the old words does not cover a new warning', async () => {
    const post = await make('Gel manicures are $30.')
    const changed = { message: 'Gel manicures are $1.', acknowledged: true }
    expect(await approvePost(db, a, post.id, changed, now)).toBe('needs_decision')
    expect(await getPost(db, a, post.id)).toMatchObject({ status: 'PENDING_APPROVAL', message: 'Gel manicures are $1.' })
    expect(await approvePost(db, a, post.id, { acknowledged: true }, now)).toBe('approved')
  })

  test('a post with no text is still held', async () => {
    const post = await make('   ')
    expect(await status(post.id)).toBe('HELD')
    expect(await approvePost(db, a, post.id, { acknowledged: true }, now)).toBe('held')
  })

  test('a warned post needs its own decision, and approve all leaves it', async () => {
    const warned = await make('Stop by today!')
    const clean = await make()
    expect(await approvePost(db, a, warned.id, {}, now)).toBe('needs_decision')
    expect(await approveAll(db, a, now)).toBe(1)
    expect(await status(clean.id)).toBe('APPROVED')
    expect(await status(warned.id)).toBe('PENDING_APPROVAL')
    expect(await approvePost(db, a, warned.id, { acknowledged: true }, now)).toBe('approved')
  })

  test('editing removes the approval', async () => {
    const post = await approved()
    expect(await editPost(db, a, post.id, { message: 'New words.' }, now)).toBe(true)
    expect(await status(post.id)).toBe('PENDING_APPROVAL')
    expect(await publish(post.id)).toBe('skipped')
  })

  test('another business can do nothing with the post', async () => {
    const post = await make()
    expect(await approvePost(db, b, post.id, {}, now)).toBe('not_found')
    expect(await editPost(db, b, post.id, { message: 'x' }, now)).toBe(false)
    expect(await cancelPost(db, b, post.id)).toBe(false)
    expect(await publishPost(db, deps, b, post.id, now)).toBe('skipped')
    expect(await getPost(db, b, post.id)).toBeNull()
  })

  test('a photo of another business cannot be attached', async () => {
    const jpeg = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#123' } }).jpeg().toBuffer()
    const theirs = await addPhoto(db, storage, b, { data: jpeg, rightsConfirmed: true })
    const post = await make(undefined, { photoId: theirs.ok ? theirs.id : '' })
    expect((await getPost(db, a, post.id))!.photoId).toBeNull()
  })
})

describe('publishing', () => {
  test('publishes once, even when asked twice at once', async () => {
    const post = await approved()
    const results = await Promise.all([publish(post.id), publish(post.id)])
    expect(results.sort()).toEqual(['published', 'skipped'])
    expect(meta.state.posts).toHaveLength(1)
    expect((await getPost(db, a, post.id))!.remotePostId).toBe(meta.state.posts[0].id)
  })

  test('not before its time', async () => {
    const post = await approved(undefined, { scheduledAt: later(HOUR) })
    expect(await publish(post.id)).toBe('skipped')
  })

  test('sends the photo', async () => {
    const jpeg = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#123' } }).jpeg().toBuffer()
    const photo = await addPhoto(db, storage, a, { data: jpeg, rightsConfirmed: true })
    const post = await approved(undefined, { photoId: photo.ok ? photo.id : null })
    await publish(post.id)
    expect(meta.state.posts[0].photo).toBe(true)
  })

  test('deleting a photo withdraws the approval of posts that use it', async () => {
    const jpeg = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#123' } }).jpeg().toBuffer()
    const photo = await addPhoto(db, storage, a, { data: jpeg, rightsConfirmed: true })
    const post = await approved(undefined, { photoId: photo.ok ? photo.id : null })
    await deletePhoto(db, storage, a, photo.ok ? photo.id : '')
    expect(await status(post.id)).toBe('PENDING_APPROVAL')
  })

  test('an offer that ended or was deleted stops the post at publish time', async () => {
    const offer = await addFact(db, a, { kind: 'discount', label: 'Winter offer', percentOff: 10, endsOn: '2027-01-31' })
    const post = await approved('10% off with our winter offer.')
    await deleteFact(db, a, offer.ok ? offer.id : '')
    expect(await publish(post.id)).toBe('held')
    expect(await status(post.id)).toBe('HELD')
    expect(meta.state.posts).toHaveLength(0)
  })

  test('a post more than a day late expires instead of appearing', async () => {
    const post = await approved()
    expect(await publish(post.id, later(25 * HOUR))).toBe('expired')
    expect(meta.state.posts).toHaveLength(0)
  })

  test('lost access pauses the connection and keeps the approval', async () => {
    const post = await approved()
    meta.failNext('publishText', 'auth')
    expect(await publish(post.id)).toBe('no_connection')
    expect(await status(post.id)).toBe('APPROVED')
    expect((await db.select().from(pageConnections))[0].status).toBe('needs_reconnect')
  })

  test('a refused post is marked failed', async () => {
    const post = await approved()
    meta.failNext('publishText', 'rejected')
    expect(await publish(post.id)).toBe('failed')
    expect(await status(post.id)).toBe('FAILED')
  })

  test('a rate limit is retried, but not for ever', async () => {
    const post = await approved()
    for (let i = 0; i < 4; i++) {
      meta.failNext('publishText', 'rate')
      expect(await publish(post.id, later(i * 2 * HOUR))).toBe('retry')
    }
    meta.failNext('publishText', 'rate')
    expect(await publish(post.id, later(9 * HOUR))).toBe('failed')
  })
})

describe('when we do not know whether it was published', () => {
  test('finds it on the Page instead of posting it again', async () => {
    const post = await approved()
    meta.failNext('publishText', 'unknown', true)
    expect(await publish(post.id)).toBe('unknown')
    expect(await publish(post.id)).toBe('skipped')
    await recoverUnknown(db, deps, a, now)
    expect(await status(post.id)).toBe('PUBLISHED')
    expect(meta.state.posts).toHaveLength(1)
  })

  test('gives up without reposting when it is not there', async () => {
    const post = await approved()
    meta.failNext('publishText', 'unknown')
    await publish(post.id)
    await recoverUnknown(db, deps, a, now)
    expect(await status(post.id)).toBe('UNKNOWN')
    await recoverUnknown(db, deps, a, later(20 * 60_000))
    expect(await status(post.id)).toBe('FAILED')
    expect(meta.state.posts).toHaveLength(0)
  })

  test('a worker that died while publishing is treated the same way', async () => {
    const post = await approved()
    await db.update(posts).set({ status: 'PUBLISHING', publishingAt: now }).where(eq(posts.id, post.id))
    await recoverUnknown(db, deps, a, later(20 * 60_000))
    expect(await status(post.id)).toBe('FAILED')
  })
})

describe('pause, expiry and published posts', () => {
  test('stop cancels everything not yet published, and nothing goes out', async () => {
    const one = await approved()
    const two = await make()
    await stopPosting(db, a)
    expect([await status(one.id), await status(two.id)]).toEqual(['CANCELLED', 'CANCELLED'])
    const sneaked = await approved()
    expect(await publish(sneaked.id)).toBe('skipped')
    await startPosting(db, a)
    expect(await publish(sneaked.id)).toBe('published')
  })

  test('an unapproved draft expires at its time', async () => {
    const post = await make(undefined, { scheduledAt: later(HOUR) })
    await expirePosts(db, a, now)
    expect(await status(post.id)).toBe('PENDING_APPROVAL')
    await expirePosts(db, a, later(2 * HOUR))
    expect(await status(post.id)).toBe('EXPIRED')
  })

  test('says when Facebook accepts an edit but the Page keeps the old words', async () => {
    const post = await approved()
    await publish(post.id)
    meta.ignoreEdits()
    expect(await editPublished(db, deps, a, post.id, 'Updated words.', now)).toBe('unchanged')
    expect((await getPost(db, a, post.id))!.message).not.toBe('Updated words.')
  })

  test('reports Facebook\'s reason when it refuses, and keeps the post', async () => {
    const post = await approved()
    await publish(post.id)
    const codes: (number | undefined)[] = []
    const noting = { ...deps, refused: (code?: number) => codes.push(code) }
    meta.failNext('deletePost', 'permission')
    expect(await removePublished(db, noting, a, post.id)).toBe('not_allowed')
    meta.failNext('editPost', 'rejected')
    expect(await editPublished(db, noting, a, post.id, 'Other words.', now)).toBe('failed')
    expect(codes).toHaveLength(2)
    expect(await status(post.id)).toBe('PUBLISHED')
  })

  test('edit and delete a published post on the Page', async () => {
    const post = await approved()
    await publish(post.id)
    expect(await editPublished(db, deps, a, post.id, 'Updated words.', now)).toBe('done')
    expect(meta.state.posts[0].message).toBe('Updated words.')
    expect(await editPublished(db, deps, a, post.id, '   ', now)).toBe('held')
    expect(await removePublished(db, deps, b, post.id)).toBe('not_found')
    expect(await removePublished(db, deps, a, post.id)).toBe('done')
    expect(meta.state.posts).toHaveLength(0)
  })
})

describe('publish now and the facts shown', () => {
  test('approves and sends a later post at once, but not one still to be checked', async () => {
    const post = await make(undefined, { scheduledAt: later(HOUR) })
    expect(await publishNow(db, deps, a, post.id, {}, now)).toBe('published')
    const priced = await make('Only $1 today.')
    expect(await publishNow(db, deps, a, priced.id, {}, now)).toBe('needs_decision')
    expect(meta.state.posts).toHaveLength(1)
  })
  test('shows the facts a draft relies on', () => {
    const f = { label: 'Gel manicure', detail: '', amountCents: 3500, amountOffCents: null, percentOff: null }
    const g = { label: 'Winter offer', detail: '', amountCents: null, amountOffCents: null, percentOff: 10 }
    expect(usedFacts('Now $35.', [f, g])).toEqual([f])
    expect(usedFacts('10% off!', [f, g])).toEqual([g])
    expect(usedFacts('Try our gel manicure.', [f, g])).toEqual([f])
  })
})
