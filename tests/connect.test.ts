import { randomBytes } from 'node:crypto'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import type { Db } from '@/db/client'
import { connectSessions, pageConnections } from '@/db/schema'
import type { TenantContext } from '@/db/tenant'
import { choosePage, disconnect, finishLogin, getConnection, pageAccess, pendingPages } from '@/meta/connect'
import { fakeMeta, type FakeMeta } from '@/meta/fake'
import { createTestDb } from '../test/helpers/db'
import { makeBusiness } from '../test/helpers/seed'

const key = randomBytes(32)
let db: Db
let meta: FakeMeta
let a: TenantContext
let b: TenantContext

beforeEach(async () => {
  db = await createTestDb()
  meta = fakeMeta()
  a = await makeBusiness(db, 'a@example.com')
  b = await makeBusiness(db, 'b@example.com')
})

describe('connecting a Page', () => {
  test('logs how many Pages Facebook sent and how many can be posted to, without naming them', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    meta.listPages = async () => [{ id: 'page-9', name: 'Secret Bakery', accessToken: 'secret-token', tasks: ['MODERATE'] }]
    expect(await finishLogin(db, meta, key, a, 'code', 'uri')).toBe(0)
    expect(log.mock.calls.flat()).toEqual(['Facebook sent 1 Page(s), 0 with permission to post.'])
    log.mockRestore()
  })

  test('lists the pages without tokens, then stores the chosen one encrypted', async () => {
    await finishLogin(db, meta, key, a, 'code', 'uri')
    expect(await pendingPages(db, key, a)).toEqual([{ id: 'page-1', name: 'Demo Page' }, { id: 'page-2', name: 'Second Demo Page' }])
    const [held] = await db.select().from(connectSessions)
    expect(held.payload).not.toContain('token')

    expect(await choosePage(db, meta, key, a, 'page-1')).toBe('connected')
    const [row] = await db.select().from(pageConnections)
    expect(row.pageToken).not.toContain('page-token')
    expect(await getConnection(db, a)).toEqual({ pageName: 'Demo Page', status: 'active' })
    expect((await pageAccess(db, key, a))?.token).toBe('page-token-page-1')
    expect(await db.select().from(connectSessions)).toHaveLength(0)
    expect(await getConnection(db, b)).toBeNull()
  })

  test('refuses a page that was not offered, or an expired choice', async () => {
    await finishLogin(db, meta, key, a, 'code', 'uri')
    expect(await choosePage(db, meta, key, a, 'page-999')).toBe('expired')
    expect(await choosePage(db, meta, key, b, 'page-1')).toBe('expired')
    await db.update(connectSessions).set({ expiresAt: new Date(0) })
    expect(await pendingPages(db, key, a)).toEqual([])
  })

  test('one Page belongs to one business', async () => {
    await finishLogin(db, meta, key, a, 'code', 'uri')
    await choosePage(db, meta, key, a, 'page-1')
    await finishLogin(db, meta, key, b, 'code', 'uri')
    expect(await choosePage(db, meta, key, b, 'page-1')).toBe('taken')
  })

  test('disconnect deletes the tokens and revokes access at Facebook', async () => {
    await finishLogin(db, meta, key, a, 'code', 'uri')
    await choosePage(db, meta, key, a, 'page-1')
    await disconnect(db, meta, key, a)
    expect(await db.select().from(pageConnections)).toHaveLength(0)
    expect(meta.state.revoked).toEqual(['fake-user'])
  })

  test('disconnect still deletes the tokens when Facebook is unreachable', async () => {
    await finishLogin(db, meta, key, a, 'code', 'uri')
    await choosePage(db, meta, key, a, 'page-1')
    meta.failNext('revoke', 'unknown')
    await disconnect(db, meta, key, a)
    expect(await db.select().from(pageConnections)).toHaveLength(0)
  })
})
