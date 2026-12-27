import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { beforeEach, describe, expect, test } from 'vitest'
import type { Db } from '@/db/client'
import {
  auditLogs, businesses, connectSessions, consents, dataDeletions, facts, inboxItems, locations, memberships, notices,
  optOuts, pageConnections, photos, posts, subscriptions, users,
} from '@/db/schema'
import { withTenant, type TenantContext } from '@/db/tenant'
import { createTestDb } from '../test/helpers/db'

let db: Db
let a: TenantContext
let b: TenantContext
let factB: string

async function seed(name: string): Promise<{ ctx: TenantContext; factId: string }> {
  const ctx = { userId: randomUUID(), businessId: randomUUID() }
  const factId = randomUUID()
  await db.insert(users).values({ id: ctx.userId, email: `${name}@example.com` })
  await withTenant(db, ctx, async (tx) => {
    await tx.insert(businesses).values({ id: ctx.businessId, name, type: 'salon', timezone: 'America/New_York' })
    await tx.insert(memberships).values(ctx)
    await tx.insert(locations).values({ businessId: ctx.businessId, name })
    await tx.insert(consents).values({ businessId: ctx.businessId, kind: 'ai_processing', version: '1' })
    await tx.insert(facts).values({ id: factId, businessId: ctx.businessId, kind: 'other', label: name })
    await tx.insert(photos).values({
      businessId: ctx.businessId, storageKey: `${name}.jpg`, sha256: name, width: 1, height: 1, bytes: 1,
      rightsConfirmedAt: new Date(),
    })
    await tx.insert(auditLogs).values({ businessId: ctx.businessId, userId: ctx.userId, action: 'seed' })
  })
  return { ctx, factId }
}

beforeEach(async () => {
  db = await createTestDb()
  a = (await seed('a')).ctx
  const second = await seed('b')
  b = second.ctx
  factB = second.factId
})

describe('tenant isolation', () => {
  test.each(Object.entries({ facts, photos, consents, locations, auditLogs, memberships }))(
    'a tenant reads only its own %s',
    async (_name, table) => {
      const rows = await withTenant(db, a, (tx) => tx.select().from(table))
      expect(rows.map((r) => r.businessId)).toEqual([a.businessId])
    },
  )

  test('a tenant reads only its own business', async () => {
    const rows = await withTenant(db, a, (tx) => tx.select().from(businesses))
    expect(rows.map((r) => r.id)).toEqual([a.businessId])
  })

  test('a tenant cannot delete another tenant row', async () => {
    await withTenant(db, a, (tx) => tx.delete(facts).where(eq(facts.id, factB)))
    expect(await withTenant(db, b, (tx) => tx.select().from(facts))).toHaveLength(1)
  })

  test('a tenant cannot update another tenant row', async () => {
    await withTenant(db, a, (tx) => tx.update(facts).set({ label: 'hacked' }).where(eq(facts.id, factB)))
    const [row] = await withTenant(db, b, (tx) => tx.select().from(facts))
    expect(row.label).toBe('b')
  })

  test('a tenant cannot insert a row for another business', async () => {
    await expect(
      withTenant(db, a, (tx) => tx.insert(facts).values({ businessId: b.businessId, kind: 'other', label: 'x' })),
    ).rejects.toThrow()
  })

  test('a tenant cannot move its row to another business', async () => {
    await expect(
      withTenant(db, a, (tx) => tx.update(facts).set({ businessId: b.businessId })),
    ).rejects.toThrow()
  })

  test('the restricted role sees nothing without a tenant', async () => {
    const rows = await db.transaction(async (tx) => {
      await tx.execute(sql`set local role app_user`)
      return tx.select().from(facts)
    })
    expect(rows).toEqual([])
  })

  test('the restricted role cannot read sign-in data', async () => {
    await expect(withTenant(db, a, (tx) => tx.select().from(users))).rejects.toThrow()
  })

  test('the audit log cannot be altered', async () => {
    await expect(withTenant(db, a, (tx) => tx.delete(auditLogs))).rejects.toThrow()
  })

  test('the role does not stick after the transaction', async () => {
    await withTenant(db, a, (tx) => tx.select().from(facts))
    expect(await db.select().from(facts)).toHaveLength(2)
  })
})

describe('isolation of the later tables', () => {
  async function seedLater(ctx: TenantContext, key: string) {
    await withTenant(db, ctx, async (tx) => {
      const b = { businessId: ctx.businessId }
      await tx.insert(pageConnections).values({ ...b, pageId: key, pageName: key, pageToken: 'x', userToken: 'x', fbUserId: key })
      await tx.insert(connectSessions).values({ ...b, payload: 'x', expiresAt: new Date() })
      await tx.insert(posts).values({ ...b, source: 'now', message: key, scheduledAt: new Date() })
      await tx.insert(notices).values({ ...b, kind: 'k', key })
      await tx.insert(inboxItems).values({ ...b, kind: 'comment', externalId: key, senderId: 's', body: 'b', receivedAt: new Date() })
      await tx.insert(optOuts).values({ ...b, senderId: 's' })
    })
  }

  test('a tenant reads and changes only its own rows', async () => {
    await seedLater(a, 'a')
    await seedLater(b, 'b')
    for (const table of [pageConnections, connectSessions, posts, notices, inboxItems, optOuts]) {
      const rows = await withTenant(db, a, (tx) => tx.select().from(table))
      expect(rows.map((r) => r.businessId)).toEqual([a.businessId])
    }
    await withTenant(db, a, (tx) => tx.delete(posts))
    expect(await withTenant(db, b, (tx) => tx.select().from(posts))).toHaveLength(1)
  })

  test('a tenant cannot write a row for another business', async () => {
    await expect(
      withTenant(db, a, (tx) =>
        tx.insert(posts).values({ businessId: b.businessId, source: 'now', message: 'x', scheduledAt: new Date() }),
      ),
    ).rejects.toThrow()
  })

  test('the restricted role cannot grant itself a subscription or read deletions', async () => {
    await expect(
      withTenant(db, a, (tx) => tx.insert(subscriptions).values({ businessId: a.businessId, customerId: 'c', status: 'active' })),
    ).rejects.toThrow()
    await expect(withTenant(db, a, (tx) => tx.select().from(dataDeletions))).rejects.toThrow()
  })
})
