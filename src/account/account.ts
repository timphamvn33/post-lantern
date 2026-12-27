import { safely } from '@/db/errors'
import { randomBytes } from 'node:crypto'
import { and, eq, inArray, isNull, lt, or } from 'drizzle-orm'
import { PAID } from '@/billing/billing'
import { AI_CONSENT_VERSION } from '@/business/consent'
import { audit } from '@/db/audit'
import type { Db } from '@/db/client'
import {
  businesses, connectSessions, consents, dataDeletions, inboxItems, loginTokens, optOuts, pageConnections,
  rateEvents, sessions, subscriptions, users,
} from '@/db/schema'
import { withTenant, type TenantContext } from '@/db/tenant'
import type { MetaClient } from '@/meta/client'
import { disconnect } from '@/meta/connect'
import type { PhotoStorage } from '@/photos/storage'

export type DeleteDeps = {
  meta: MetaClient | null
  key: Buffer
  storage: PhotoStorage
  /** False when a paid subscription exists and could not be cancelled. */
  cancelSubscription?: (businessId: string) => Promise<boolean>
}

/** Deletes the business, the sign-in and the photo files. It cannot be undone. */
async function deleteAccountQuery(db: Db, deps: DeleteDeps, ctx: TenantContext): Promise<'deleted' | 'billing'> {
  // First, so nobody is billed for an account that no longer exists.
  if (deps.cancelSubscription) {
    if (!(await deps.cancelSubscription(ctx.businessId))) return 'billing'
  } else {
    // Billing is switched off here, so a live subscription cannot be cancelled.
    const [paid] = await db.select().from(subscriptions).where(eq(subscriptions.businessId, ctx.businessId))
    if (paid && PAID.includes(paid.status)) return 'billing'
  }
  await disconnect(db, deps.meta, deps.key, ctx)

  // The restricted role cannot delete a business, so this uses the owner connection.
  await db.transaction(async (tx) => {
    const [user] = await tx.select({ email: users.email }).from(users).where(eq(users.id, ctx.userId))
    await tx.delete(businesses).where(eq(businesses.id, ctx.businessId))
    if (user) {
      await tx.delete(loginTokens).where(eq(loginTokens.email, user.email))
      await tx.delete(rateEvents).where(eq(rateEvents.key, `login:email:${user.email}`))
      await tx.delete(users).where(eq(users.id, ctx.userId))
    }
  })
  // The whole folder, so nothing is left behind if a file is missed or one delete fails.
  await deps.storage.deleteAll(ctx.businessId)
  return 'deleted'
}
export const deleteAccount = safely(deleteAccountQuery)

/** Meta's data deletion callback: removes what came from Facebook for that person. */
async function deleteFacebookDataQuery(db: Db, fbUserId: string): Promise<string> {
  const code = randomBytes(8).toString('hex')
  await db.transaction(async (tx) => {
    const rows = await tx
      .select({ id: pageConnections.businessId })
      .from(pageConnections)
      .where(eq(pageConnections.fbUserId, fbUserId))
    const ids = rows.map((r) => r.id)
    if (ids.length) {
      for (const table of [inboxItems, optOuts, connectSessions, pageConnections]) {
        await tx.delete(table).where(inArray(table.businessId, ids))
      }
    }
    await tx.insert(dataDeletions).values({ code })
  })
  return code
}
export const deleteFacebookData = safely(deleteFacebookDataQuery)

export async function setAiConsent(db: Db, ctx: TenantContext, agreed: boolean): Promise<void> {
  await withTenant(db, ctx, async (tx) => {
    const current = and(eq(consents.businessId, ctx.businessId), eq(consents.kind, 'ai_processing'), isNull(consents.revokedAt))
    await tx.update(consents).set({ revokedAt: new Date() }).where(current)
    if (agreed) await tx.insert(consents).values({ businessId: ctx.businessId, kind: 'ai_processing', version: AI_CONSENT_VERSION })
    await audit(tx, { ...ctx, action: agreed ? 'consent.granted' : 'consent.revoked' })
  })
}

async function signOutEverywhereQuery(db: Db, userId: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.userId, userId))
}
export const signOutEverywhere = safely(signOutEverywhereQuery)

/** Removes expired sign-in records. Some hold email addresses. */
async function purgeExpiredQuery(db: Db, now = new Date()): Promise<void> {
  const dayAgo = new Date(now.getTime() - 86_400_000)
  await db.delete(loginTokens).where(or(lt(loginTokens.expiresAt, dayAgo), lt(loginTokens.usedAt, dayAgo)))
  await db.delete(sessions).where(lt(sessions.expiresAt, now))
  await db.delete(connectSessions).where(lt(connectSessions.expiresAt, now))
  await db.delete(rateEvents).where(lt(rateEvents.at, new Date(now.getTime() - 2 * 86_400_000)))
}
export const purgeExpired = safely(purgeExpiredQuery)
