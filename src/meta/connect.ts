import { and, eq, gt, ne } from 'drizzle-orm'
import { z } from 'zod'
import { open, seal } from '@/crypto/secrets'
import { audit } from '@/db/audit'
import type { Db } from '@/db/client'
import { isUniqueViolation, safely } from '@/db/errors'
import { connectSessions, pageConnections, posts } from '@/db/schema'
import { withTenant, type TenantContext } from '@/db/tenant'
import { INBOX_SCOPES, MetaError, PUBLISH_SCOPES, type MetaClient } from './client'

const CHOICE_MINUTES = 10

const pending = z.object({
  userToken: z.string(),
  fbUserId: z.string(),
  pages: z.array(z.object({ id: z.string(), name: z.string(), accessToken: z.string() })),
})

/** After Facebook's redirect. The caller has already checked the OAuth `state`. */
export async function finishLogin(
  db: Db,
  meta: MetaClient,
  key: Buffer,
  ctx: TenantContext,
  code: string,
  redirectUri: string,
  now = new Date(),
): Promise<number> {
  const userToken = await meta.exchangeCode(code, redirectUri)
  const fbUserId = await meta.userId(userToken)
  const sent = await meta.listPages(userToken)
  const pages = sent
    .filter((p) => p.tasks.includes('CREATE_CONTENT') || p.tasks.includes('MANAGE'))
    .map(({ id, name, accessToken }) => ({ id, name, accessToken }))
  // Counts only: tells apart "no Page was shared with us" from "shared, but we may not post".
  console.log(`Facebook sent ${sent.length} Page(s), ${pages.length} with permission to post.`)
  const row = {
    businessId: ctx.businessId,
    payload: seal(JSON.stringify({ userToken, fbUserId, pages }), ctx.businessId, key),
    expiresAt: new Date(now.getTime() + CHOICE_MINUTES * 60_000),
  }
  await withTenant(db, ctx, (tx) =>
    tx.insert(connectSessions).values(row).onConflictDoUpdate({ target: connectSessions.businessId, set: row }),
  )
  return pages.length
}

async function readPending(db: Db, key: Buffer, ctx: TenantContext, now: Date) {
  const [row] = await withTenant(db, ctx, (tx) =>
    tx
      .select()
      .from(connectSessions)
      .where(and(eq(connectSessions.businessId, ctx.businessId), gt(connectSessions.expiresAt, now))),
  )
  if (!row) return null
  try {
    return pending.parse(JSON.parse(open(row.payload, ctx.businessId, key)))
  } catch {
    return null
  }
}

export async function pendingPages(db: Db, key: Buffer, ctx: TenantContext, now = new Date()) {
  return (await readPending(db, key, ctx, now))?.pages.map(({ id, name }) => ({ id, name })) ?? []
}

async function choosePageQuery(
  db: Db,
  meta: MetaClient,
  key: Buffer,
  ctx: TenantContext,
  pageId: string,
  options: { inbox?: boolean; now?: Date } = {},
): Promise<'connected' | 'connected_no_inbox' | 'expired' | 'taken'> {
  const held = await readPending(db, key, ctx, options.now ?? new Date())
  const page = held?.pages.find((p) => p.id === pageId)
  if (!held || !page) return 'expired'
  const row = {
    businessId: ctx.businessId,
    pageId: page.id,
    pageName: page.name,
    pageToken: seal(page.accessToken, ctx.businessId, key),
    userToken: seal(held.userToken, ctx.businessId, key),
    fbUserId: held.fbUserId,
    status: 'active',
    inboxCheckedAt: null,
    inboxProblem: '',
    connectedAt: new Date(),
  }
  // The person choosing has just proved they manage this Page, so a dead link elsewhere gives way.
  await db
    .delete(pageConnections)
    .where(and(eq(pageConnections.pageId, page.id), eq(pageConnections.status, 'needs_reconnect'), ne(pageConnections.businessId, ctx.businessId)))
  try {
    await withTenant(db, ctx, async (tx) => {
      const [previous] = await tx
        .select({ pageId: pageConnections.pageId })
        .from(pageConnections)
        .where(eq(pageConnections.businessId, ctx.businessId))
      // Approval was for the old Page.
      if (previous && previous.pageId !== page.id) {
        await tx
          .update(posts)
          .set({ status: 'PENDING_APPROVAL', approvedAt: null, approvedBy: null })
          .where(and(eq(posts.businessId, ctx.businessId), eq(posts.status, 'APPROVED')))
      }
      await tx.insert(pageConnections).values(row).onConflictDoUpdate({ target: pageConnections.businessId, set: row })
      await tx.delete(connectSessions).where(eq(connectSessions.businessId, ctx.businessId))
      await audit(tx, { ...ctx, action: 'page.connected', targetId: page.id })
    })
  } catch (error) {
    if (isUniqueViolation(error)) return 'taken'
    throw error
  }
  if (options.inbox) {
    try {
      await meta.subscribePage(page.id, page.accessToken)
    } catch (error) {
      if (!(error instanceof MetaError)) throw error
      return 'connected_no_inbox'
    }
  }
  return 'connected'
}
export const choosePage = safely(choosePageQuery)

export async function getConnection(db: Db, ctx: TenantContext) {
  const [row] = await withTenant(db, ctx, (tx) =>
    tx
      .select({ pageName: pageConnections.pageName, status: pageConnections.status })
      .from(pageConnections)
      .where(eq(pageConnections.businessId, ctx.businessId)),
  )
  return row ?? null
}

/** For server code that calls Facebook. The token never goes to a browser, a log or the AI. */
export async function pageAccess(db: Db, key: Buffer, ctx: TenantContext) {
  const [row] = await withTenant(db, ctx, (tx) =>
    tx.select().from(pageConnections).where(eq(pageConnections.businessId, ctx.businessId)),
  )
  if (!row || row.status !== 'active') return null
  try {
    return { pageId: row.pageId, token: open(row.pageToken, ctx.businessId, key) }
  } catch {
    // The key changed: the stored token is useless until the owner connects again.
    await markNeedsReconnect(db, ctx)
    return null
  }
}

export async function markNeedsReconnect(db: Db, ctx: TenantContext): Promise<void> {
  await withTenant(db, ctx, async (tx) => {
    await tx.update(pageConnections).set({ status: 'needs_reconnect' }).where(eq(pageConnections.businessId, ctx.businessId))
    await audit(tx, { ...ctx, action: 'page.access_lost' })
  })
}

async function disconnectQuery(db: Db, meta: MetaClient | null, key: Buffer, ctx: TenantContext): Promise<void> {
  const [row] = await withTenant(db, ctx, (tx) =>
    tx.select().from(pageConnections).where(eq(pageConnections.businessId, ctx.businessId)),
  )
  if (row && meta) {
    // Revoking applies to the Facebook user, so keep it if they also connected another business.
    const others = await db
      .select({ id: pageConnections.businessId })
      .from(pageConnections)
      .where(and(eq(pageConnections.fbUserId, row.fbUserId), ne(pageConnections.businessId, ctx.businessId)))
    if (others.length === 0) {
      try {
        await meta.revoke(row.fbUserId, open(row.userToken, ctx.businessId, key), [...INBOX_SCOPES, ...PUBLISH_SCOPES].reverse())
      } catch {
        // Our copy of the tokens is deleted whatever Facebook answers, readable or not.
      }
    }
  }
  await withTenant(db, ctx, async (tx) => {
    await tx.delete(pageConnections).where(eq(pageConnections.businessId, ctx.businessId))
    await tx.delete(connectSessions).where(eq(connectSessions.businessId, ctx.businessId))
    await audit(tx, { ...ctx, action: 'page.disconnected' })
  })
}
export const disconnect = safely(disconnectQuery)
