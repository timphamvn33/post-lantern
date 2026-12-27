import { randomBytes } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, test } from 'vitest'
import { fakeWriter } from '@/ai/fake'
import type { Db } from '@/db/client'
import { pageConnections } from '@/db/schema'
import type { TenantContext } from '@/db/tenant'
import { dismissItem, inboxAlerts, listInbox, processInbox, redraft, syncInbox, type InboxDeps } from '@/inbox/inbox'
import { choosePage, finishLogin } from '@/meta/connect'
import { fakeMeta, type FakeMeta } from '@/meta/fake'
import { createTestDb } from '../test/helpers/db'
import { makeBusiness } from '../test/helpers/seed'

const now = new Date('2026-12-24T17:00:00Z')
const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000)
let db: Db
let meta: FakeMeta
let deps: InboxDeps
let a: TenantContext
let b: TenantContext

beforeEach(async () => {
  db = await createTestDb()
  meta = fakeMeta()
  deps = { meta, key: randomBytes(32), writer: fakeWriter() }
  a = await makeBusiness(db, 'a@example.com', { hours: 'Mon to Sat 9am to 7pm' })
  b = await makeBusiness(db, 'b@example.com')
  await finishLogin(db, meta, deps.key, a, 'code', 'uri', now)
  await choosePage(db, meta, deps.key, a, 'page-1', { now })
})

const sync = (at = now) => syncInbox(db, deps, a, at)
const items = () => listInbox(db, a)
const said = (id: string, text: string, extra: object = {}) =>
  meta.addComment({ id, postId: 'page-1_1', text, senderId: 'u1', senderName: 'Sam', at: ago(5), ...extra })
const wrote = (id: string, text: string, extra: object = {}) =>
  meta.addMessage({ id, thread: 't1', text, senderId: 'u2', senderName: 'Alex', at: ago(5), ...extra })
const connection = async () => (await db.select().from(pageConnections).where(eq(pageConnections.businessId, a.businessId)))[0]

describe('checking the Page for comments and messages', () => {
  test('brings in new ones once, with who wrote them and which post', async () => {
    said('c1', 'Love it')
    wrote('m1', 'Are you open?')
    expect(await sync()).toBe('ok')
    await sync()
    const found = await items()
    expect(found.map((i) => [i.kind, i.senderName, i.body, i.postRef]).sort()).toEqual([
      ['comment', 'Sam', 'Love it', 'page-1_1'],
      ['message', 'Alex', 'Are you open?', ''],
    ])
    expect(await listInbox(db, b)).toHaveLength(0)
    expect((await connection()).inboxCheckedAt).toEqual(now)
  })

  test('leaves out what the Page itself wrote, old ones and empty ones', async () => {
    said('c1', 'Our words', { senderId: 'page-1' })
    said('c2', 'Last month', { at: ago(60 * 24 * 30) })
    said('c3', '  ')
    wrote('m1', 'Our answer', { senderId: 'page-1' })
    await sync()
    expect(await items()).toHaveLength(0)
  })

  test('marks what was answered on Facebook, whether seen before or not', async () => {
    said('c1', 'Price?')
    wrote('m1', 'Hello?')
    await sync()
    said('r1', 'Ten dollars', { senderId: 'page-1', parentId: 'c1', at: ago(1) })
    wrote('m2', 'Hi there', { senderId: 'page-1', at: ago(1) })
    said('c2', 'Where?')
    said('r2', 'Main St', { senderId: 'page-1', parentId: 'c2', at: ago(1) })
    await sync()
    expect((await items()).map((i) => i.status)).toEqual(['answered', 'answered'])
  })

  test('a reply to one of our replies is new, and our own reply does not answer it', async () => {
    said('c1', 'Price?')
    said('r1', 'Ten dollars', { senderId: 'page-1', parentId: 'c1', at: ago(4) })
    said('c2', 'And for two?', { parentId: 'c1', at: ago(2) })
    await sync()
    expect((await items()).map((i) => i.body)).toEqual(['And for two?'])
  })

  test('says when Facebook has not given the permission, and still reads the rest', async () => {
    said('c1', 'Hi')
    meta.failNext('listMessages', 'permission')
    expect(await sync()).toBe('ok')
    expect(await items()).toHaveLength(1)
    expect((await connection()).inboxProblem).toBe('messages')
    await sync()
    expect((await connection()).inboxProblem).toBe('')
  })

  test('an ended login asks for the Page to be connected again', async () => {
    meta.failNext('listComments', 'auth')
    expect(await sync()).toBe('no_connection')
    expect((await connection()).status).toBe('needs_reconnect')
  })

  test('nothing is read without a connected Page', async () => {
    expect(await syncInbox(db, deps, b, now)).toBe('no_connection')
  })
})

describe('drafts and alerts', () => {
  test('a reply is drafted and waits, and can be drafted again', async () => {
    said('c1', 'What are your hours?')
    await sync()
    await processInbox(db, { ...deps, writer: null }, a, now)
    let [item] = await items()
    expect([item.status, item.draft]).toEqual(['needs_review', ''])
    expect(await redraft(db, deps, b, item.id, now)).toBe(false)
    expect(await redraft(db, deps, a, item.id, now)).toBe(true)
    ;[item] = await items()
    expect(item.draft).toContain('9am to 7pm')
    expect(meta.state.replies).toHaveLength(0)
  })

  test('alerts count what is waiting, newest first, for the owner only', async () => {
    said('c1', 'First', { at: ago(10) })
    wrote('m1', 'Second')
    await sync()
    const alerts = await inboxAlerts(db, a)
    expect(alerts.count).toBe(2)
    expect(alerts.latest.map((i) => [i.who, i.text])).toEqual([['Alex', 'Second'], ['Sam', 'First']])
    expect((await inboxAlerts(db, b)).count).toBe(0)
    await dismissItem(db, a, alerts.latest[0].id)
    const after = await inboxAlerts(db, a)
    expect(after.count).toBe(1)
    expect(after.stamp).not.toBe(alerts.stamp)
  })
})
