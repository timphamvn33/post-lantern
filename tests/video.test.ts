import { randomBytes } from 'node:crypto'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, test } from 'vitest'
import type { TenantContext } from '@/db/tenant'
import type { Db } from '@/db/client'
import { choosePage, finishLogin } from '@/meta/connect'
import { fakeMeta, type FakeMeta } from '@/meta/fake'
import { graphClient } from '@/meta/graph'
import { addPhoto, getMedia, listPhotos, MAX_VIDEOS } from '@/photos/photos'
import { localStorage, type PhotoStorage } from '@/photos/storage'
import { processVideo } from '@/photos/video'
import { createPost, approvePost, getPost } from '@/posts/posts'
import { editPublished, publishPost, type PublishDeps } from '@/posts/publish'
import { createTestDb } from '../test/helpers/db'
import { makeBusiness } from '../test/helpers/seed'
import { video } from '../test/helpers/video'

describe('checking a video', () => {
  test('a short MP4 or phone MOV is accepted', () => {
    expect(processVideo(video())).toMatchObject({ ok: true, width: 1080, height: 1920, extension: 'mp4' })
    expect(processVideo(video({ brand: 'qt  ' }))).toMatchObject({ ok: true, extension: 'mov' })
  })

  test('location and other notes are wiped without moving anything else', () => {
    const input = video({ location: '+40.7128-074.0060/' })
    const result = processVideo(input)
    if (!result.ok) throw new Error(result.reason)
    expect(result.data.toString('latin1')).not.toContain('40.7128')
    expect(result.data).toHaveLength(input.length)
    expect(result.data.indexOf('mdat')).toBe(input.indexOf('mdat'))
    expect(processVideo(result.data)).toMatchObject({ ok: true })
  })

  test.each([
    ['too short', video({ seconds: 2 }), 'video_length'],
    ['too long', video({ seconds: 91 }), 'video_length'],
    ['only sound', video({ track: 'soun' }), 'unsupported'],
    ['cut off', video().subarray(0, 60), 'unsupported'],
    ['not a video', Buffer.from('....ftypisom then nothing'), 'unsupported'],
  ])('refuses one that is %s', (_name, data, reason) => {
    expect(processVideo(data)).toEqual({ ok: false, reason })
  })
})

describe('a video post', () => {
  const now = new Date('2026-12-24T17:00:00Z')
  let db: Db
  let storage: PhotoStorage
  let meta: FakeMeta
  let deps: PublishDeps
  let a: TenantContext

  beforeEach(async () => {
    db = await createTestDb()
    storage = localStorage(await mkdtemp(join(tmpdir(), 'fbap-')))
    meta = fakeMeta(undefined, () => now)
    deps = { meta, key: randomBytes(32), storage }
    a = await makeBusiness(db, 'a@example.com')
    await finishLogin(db, meta, deps.key, a, 'code', 'uri', now)
    await choosePage(db, meta, deps.key, a, 'page-1', { now })
  })

  const upload = async (seconds = 15) => {
    const result = await addPhoto(db, storage, a, { data: video({ seconds }), rightsConfirmed: true })
    if (!result.ok) throw new Error(result.reason)
    return result.id
  }

  test('is kept as a video', async () => {
    const id = await upload()
    expect(await listPhotos(db, a)).toMatchObject([{ id, kind: 'video' }])
    expect((await getMedia(db, storage, a, id))!.type).toBe('video/mp4')
  })

  test('waits for approval, goes out as a video, and its words can be changed', async () => {
    const post = await createPost(db, a, { source: 'weekly', message: 'See us at work.', scheduledAt: now, photoId: await upload() }, now)
    expect(await publishPost(db, deps, a, post.id, now)).toBe('skipped')
    expect(await approvePost(db, a, post.id, {}, now)).toBe('approved')
    expect(await publishPost(db, deps, a, post.id, now)).toBe('published')
    expect(meta.state.posts).toMatchObject([{ message: 'See us at work.', video: true }])
    expect((await getPost(db, a, post.id))!.remotePostId).not.toContain('_')
    expect(await editPublished(db, deps, a, post.id, 'See the whole team.', now)).toBe('done')
    expect(meta.state.posts[0].message).toBe('See the whole team.')
  })

  test(`at most ${MAX_VIDEOS} are kept`, async () => {
    for (let i = 0; i < MAX_VIDEOS; i++) await upload(3 + i)
    expect(await addPhoto(db, storage, a, { data: video({ seconds: 80 }), rightsConfirmed: true })).toEqual({ ok: false, reason: 'video_limit' })
  })
})

describe('what is sent to Facebook', () => {
  const calls: { url: string; body: unknown }[] = []
  const client = graphClient({
    appId: 'app',
    appSecret: 'secret',
    fetch: (async (url: URL, init: RequestInit) => {
      calls.push({ url: url.toString(), body: init.body })
      return new Response(JSON.stringify({ id: '555' }))
    }) as typeof fetch,
  })
  beforeEach(() => void calls.splice(0))

  test('a video goes to the video host with its words as the description', async () => {
    expect(await client.publishVideo('page', 'token', 'Hello', video(), 'video/mp4')).toEqual({ postId: '555' })
    expect(calls[0].url).toBe('https://graph-video.facebook.com/v27.0/page/videos')
    const form = calls[0].body as FormData
    expect(form.get('description')).toBe('Hello')
    expect((form.get('source') as Blob).type).toBe('video/mp4')
  })

  test('editing a video changes its description, a post its message', async () => {
    await client.editPost('555', 'token', 'New')
    await client.editPost('1_2', 'token', 'New')
    expect((calls[0].body as URLSearchParams).get('description')).toBe('New')
    expect((calls[1].body as URLSearchParams).get('message')).toBe('New')
  })
})
