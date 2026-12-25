import { randomBytes } from 'node:crypto'
import { beforeEach, describe, expect, test } from 'vitest'
import { fakeWriter } from '@/ai/fake'
import type { Writer } from '@/ai/writer'
import type { Db } from '@/db/client'
import { businesses, inboxItems, optOuts } from '@/db/schema'
import type { TenantContext } from '@/db/tenant'
import { dismissItem, listInbox, processInbox, receive, sendReply, type InboxDeps } from '@/inbox/inbox'
import { choosePage, finishLogin } from '@/meta/connect'
import { fakeMeta, type FakeMeta } from '@/meta/fake'
import { createTestDb } from '../test/helpers/db'
import { makeBusiness } from '../test/helpers/seed'

const key = randomBytes(32)
const now = new Date('2026-12-24T17:00:00Z')
let db: Db
let meta: FakeMeta
let deps: InboxDeps
let a: TenantContext
let b: TenantContext

beforeEach(async () => {
  db = await createTestDb()
  meta = fakeMeta()
  deps = { meta, key, writer: fakeWriter() }
  a = await makeBusiness(db, 'a@example.com', { hours: 'Mon to Sat 9am to 7pm' })
  b = await makeBusiness(db, 'b@example.com')
  await finishLogin(db, meta, key, a, 'code', 'uri', now)
  await choosePage(db, meta, key, a, 'page-1', { now })
})

const message = (mid: string, text: string, sender = 'u1', extra: object = {}) => ({
  object: 'page',
  entry: [{ id: 'page-1', messaging: [{ sender: { id: sender }, timestamp: now.getTime(), message: { mid, text, ...extra } }] }],
})
const comment = (id: string, text: string, from = 'u2') => ({
  object: 'page',
  entry: [{ id: 'page-1', changes: [{ field: 'feed', value: { item: 'comment', verb: 'add', comment_id: id, message: text, from: { id: from }, created_time: now.getTime() / 1000 } }] }],
})
const items = () => listInbox(db, a)
const process = (d: InboxDeps = deps, at = now) => processInbox(db, d, a, at)
const autoOn = () => db.update(businesses).set({ autoReply: true })

describe('receiving', () => {
  test('stores a comment and a message once, for the business that owns the Page', async () => {
    for (let i = 0; i < 2; i++) {
      await receive(db, message('m1', 'Hi'))
      await receive(db, comment('c1', 'Nice!'))
    }
    expect((await items()).map((x) => x.kind).sort()).toEqual(['comment', 'message'])
    expect(await listInbox(db, b)).toHaveLength(0)
  })
  test('ignores our own replies, echoes, edits and unknown Pages', async () => {
    await receive(db, comment('c1', 'Our reply', 'page-1'))
    await receive(db, message('m1', 'echo', 'page-1', { is_echo: true }))
    await receive(db, { object: 'page', entry: [{ id: 'other', messaging: message('m2', 'x').entry[0].messaging }] })
    await receive(db, { object: 'user' })
    await receive(db, 'junk')
    expect(await db.select().from(inboxItems)).toHaveLength(0)
  })
})

describe('replying', () => {
  test('by default every reply waits for the owner', async () => {
    await receive(db, message('m1', 'What are your hours?'))
    await process()
    const [item] = await items()
    expect(item.status).toBe('needs_review')
    expect(item.draft).toContain('9am to 7pm')
    expect(meta.state.replies).toHaveLength(0)
  })

  test('with automatic replies on, a safe question is answered and marked automated', async () => {
    await autoOn()
    await receive(db, message('m1', 'What are your hours?'))
    await receive(db, message('m2', 'My nails fell off, I want a refund', 'u3'))
    await process()
    await process()
    expect(meta.state.replies).toHaveLength(1)
    expect(meta.state.replies[0].text).toContain('(Automated reply)')
    expect((await items()).map((x) => x.status).sort()).toEqual(['needs_review', 'sent'])
  })

  test('never automatically when the draft states something unconfirmed', async () => {
    await autoOn()
    const inventing: Writer = { ...deps.writer!, reply: async () => ({ reply: 'It is $5 today!', category: 'price', sure: true }) }
    await receive(db, message('m1', 'Price?'))
    await process({ ...deps, writer: inventing })
    expect((await items())[0].status).toBe('needs_review')
    expect(meta.state.replies).toHaveLength(0)
  })

  test('does not answer one person again and again', async () => {
    await autoOn()
    for (let i = 0; i < 6; i++) await receive(db, message(`m${i}`, 'hours?'))
    await process()
    expect(meta.state.replies).toHaveLength(3)
  })

  test('STOP ends replies to that person', async () => {
    await autoOn()
    await receive(db, message('m1', 'STOP'))
    await process()
    await receive(db, message('m2', 'hours?'))
    await process()
    expect(await db.select().from(optOuts)).toHaveLength(1)
    expect(meta.state.replies).toHaveLength(0)
  })

  test('the owner sends an edited reply once', async () => {
    await receive(db, comment('c1', 'Love it'))
    await process()
    const [item] = await items()
    expect(await sendReply(db, deps, b, item.id, 'x', now)).toBe('not_found')
    const both = await Promise.all([sendReply(db, deps, a, item.id, 'Thanks!', now), sendReply(db, deps, a, item.id, 'Thanks!', now)])
    expect(both.sort()).toEqual(['not_found', 'sent'])
    expect(meta.state.replies).toEqual([{ to: 'c1', text: 'Thanks!' }])
  })

  test('a message older than 24 hours cannot be answered here', async () => {
    await receive(db, message('m1', 'Hi'))
    await process()
    const [item] = await items()
    expect(await sendReply(db, deps, a, item.id, 'Hello', new Date(now.getTime() + 25 * 3_600_000))).toBe('too_late')
    expect(await dismissItem(db, a, item.id)).toBe(true)
  })

  test('a send with an unknown outcome is not repeated', async () => {
    await receive(db, message('m1', 'Hi'))
    await process()
    const [item] = await items()
    meta.failNext('sendMessage', 'unknown', true)
    expect(await sendReply(db, deps, a, item.id, 'Hello', now)).toBe('unknown')
    expect(await sendReply(db, deps, a, item.id, 'Hello', now)).toBe('not_found')
    expect(meta.state.replies).toHaveLength(1)
  })
})
