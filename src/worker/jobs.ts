import { eq } from 'drizzle-orm'
import { purgeExpired } from '@/account/account'
import type { Writer } from '@/ai/writer'
import type { Db } from '@/db/client'
import { businesses, memberships, notices, pageConnections, users } from '@/db/schema'
import { withTenant, type TenantContext } from '@/db/tenant'
import { todayIn } from '@/facts/money'
import { processInbox, purgeInbox } from '@/inbox/inbox'
import type { Mailer } from '@/mail/mailer'
import type { MetaClient } from '@/meta/client'
import type { PhotoStorage } from '@/photos/storage'
import { draftSlots } from '@/posts/draft'
import { listPosts } from '@/posts/posts'
import { expirePosts, publishPost, recoverUnknown } from '@/posts/publish'
import { addDays, mondayOf, slotsBetween, weekdayOf } from '@/posts/time'

export type JobDeps = {
  /** Null when Facebook or the AI is not configured: that part is skipped. */
  meta: MetaClient | null
  writer: Writer | null
  key: Buffer | null
  mailer: Mailer
  storage: PhotoStorage
  appUrl: string
  /** Comments and messages are handled only when the inbox permissions are enabled. */
  inbox?: boolean
  /** Whether the business's plan includes the service. */
  allowed?: (ctx: TenantContext) => Promise<boolean>
  /** The most drafts the plan makes in a week. */
  weeklyLimit?: (ctx: TenantContext) => Promise<number>
  log?: (line: string) => void
}

/** Sends an email only if this one has not been sent before. */
async function once(db: Db, ctx: TenantContext, kind: string, key: string, send: () => Promise<void>): Promise<void> {
  const [claimed] = await withTenant(db, ctx, (tx) =>
    tx.insert(notices).values({ businessId: ctx.businessId, kind, key }).onConflictDoNothing().returning(),
  )
  if (claimed) await send()
}

async function weekly(db: Db, deps: JobDeps, ctx: TenantContext, email: string, now: Date): Promise<void> {
  const [business] = await withTenant(db, ctx, (tx) => tx.select().from(businesses).where(eq(businesses.id, ctx.businessId)))
  if (business.stoppedAt) return
  const today = todayIn(business.timezone, now)
  const weekday = weekdayOf(today)
  const nextMonday = addDays(mondayOf(today), 7)
  const mail = (subject: string, text: string) => deps.mailer.send(email, subject, text)

  // Thursday onwards: ask what is new, so it can be in next week's drafts.
  if (weekday === 4 || weekday === 5) {
    await once(db, ctx, 'check_in', nextMonday, () =>
      mail('Anything new next week?', `Add any events, offers or photos and they will be in next week's drafts:\n${deps.appUrl}/facts\n\nNothing new is fine.`),
    )
  }

  // At the weekend: draft next week.
  if ((weekday === 6 || weekday === 0) && deps.writer) {
    const limit = deps.weeklyLimit ? await deps.weeklyLimit(ctx) : 7
    const slots = slotsBetween(business, nextMonday, 7).slice(0, limit)
    const result = await draftSlots(db, { writer: deps.writer, storage: deps.storage }, ctx, { weekStart: nextMonday, slots }, now)
    if (result.created) {
      await once(db, ctx, 'review', nextMonday, () =>
        mail('Your posts are ready to review', `Nothing is published until you approve it:\n${deps.appUrl}/posts`),
      )
    }
    if (result.failed) {
      await once(db, ctx, 'draft_failed', nextMonday, () =>
        mail('Some drafts could not be written', `You can write them yourself or try again:\n${deps.appUrl}/posts`),
      )
    }
  }
}

async function remind(db: Db, deps: JobDeps, ctx: TenantContext, email: string, now: Date): Promise<void> {
  const waiting = await listPosts(db, ctx, ['PENDING_APPROVAL', 'HELD'])
  const soon = waiting.find(
    (p) => p.source === 'weekly' && p.scheduledAt > now && p.scheduledAt.getTime() - now.getTime() <= 24 * 3_600_000,
  )
  if (!soon?.weekStart) return
  await once(db, ctx, 'reminder', soon.weekStart, () =>
    deps.mailer.send(email, 'Your posts are waiting for approval', `A post expires if it is not approved in time:\n${deps.appUrl}/posts`),
  )
}

async function forBusiness(db: Db, deps: JobDeps, ctx: TenantContext, email: string, now: Date): Promise<void> {
  await expirePosts(db, ctx, now)
  const [connection] = await db
    .select({ status: pageConnections.status })
    .from(pageConnections)
    .where(eq(pageConnections.businessId, ctx.businessId))
  if (connection?.status === 'needs_reconnect') {
    await once(db, ctx, 'reconnect', todayIn('America/New_York', now).slice(0, 7), () =>
      deps.mailer.send(email, 'Reconnect your Facebook Page', `Publishing is paused until you reconnect:\n${deps.appUrl}/connect`),
    )
  }
  if (!connection) return
  const allowed = deps.allowed ? await deps.allowed(ctx) : true
  if (deps.meta && deps.key) {
    const publishing = { meta: deps.meta, key: deps.key, storage: deps.storage }
    // Checking what already happened is always allowed.
    await recoverUnknown(db, publishing, ctx, now)
    if (allowed && connection.status === 'active') {
      const due = (await listPosts(db, ctx, ['APPROVED'])).filter((p) => p.scheduledAt <= now)
      for (const post of due) await publishPost(db, publishing, ctx, post.id, now)
    }
  }
  if (!allowed) return
  if (deps.inbox && deps.meta && deps.key) await processInbox(db, { meta: deps.meta, key: deps.key, writer: deps.writer }, ctx, now)
  await weekly(db, deps, ctx, email, now)
  await remind(db, deps, ctx, email, now)
}

/** One pass over every business. Safe to run as often as wanted. */
export async function runJobs(db: Db, deps: JobDeps, now = new Date()): Promise<void> {
  // The owner connection lists who to work for; all work on their data then runs as the tenant.
  const owners = await db
    .select({ userId: memberships.userId, businessId: memberships.businessId, email: users.email })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
  const log = deps.log ?? console.error
  await purgeExpired(db, now)
  await purgeInbox(db, now)
  for (const { email, ...ctx } of owners) {
    try {
      await forBusiness(db, deps, ctx, email, now)
    } catch (error) {
      // The error text may hold personal data, so only its kind is logged.
      log(`Job failed for business ${ctx.businessId}: ${error instanceof Error ? error.name : 'unknown'}`)
    }
  }
}

