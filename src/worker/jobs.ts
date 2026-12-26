import { explain } from '@/db/errors'
import { eq } from 'drizzle-orm'
import { purgeExpired } from '@/account/account'
import { allow } from '@/auth/rate-limit'
import type { Illustrator } from '@/ai/picture'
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
import { draftHolidays } from '@/posts/holidays'
import { listPosts } from '@/posts/posts'
import { expirePosts, publishPost, recoverUnknown } from '@/posts/publish'
import { addDays, mondayOf, slotsBetween, weekdayOf } from '@/posts/time'

export type JobDeps = {
  /** Null when Facebook or the AI is not configured: that part is skipped. */
  meta: MetaClient | null
  writer: Writer | null
  illustrator?: Illustrator | null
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

/** Sends an email unless it has already gone. A failed send is tried again on a later pass. */
async function once(db: Db, ctx: TenantContext, kind: string, key: string, send: () => Promise<void>): Promise<void> {
  const [claimed] = await withTenant(db, ctx, (tx) =>
    tx.insert(notices).values({ businessId: ctx.businessId, kind, key }).onConflictDoNothing().returning(),
  )
  if (!claimed) return
  try {
    await send()
  } catch (error) {
    await db.delete(notices).where(eq(notices.id, claimed.id))
    throw error
  }
}

type Owner = { ctx: TenantContext; email: string }

async function weekly(db: Db, deps: JobDeps, { ctx, email }: Owner, now: Date): Promise<void> {
  const [business] = await withTenant(db, ctx, (tx) => tx.select().from(businesses).where(eq(businesses.id, ctx.businessId)))
  if (business.stoppedAt) return
  const today = todayIn(business.timezone, now)
  const weekday = weekdayOf(today)
  const nextMonday = addDays(mondayOf(today), 7)
  const mail = (subject: string, text: string) => deps.mailer.send(email, subject, text)

  // Thursday onwards: ask what is new, so it can be in next week's drafts.
  if (weekday === 4 || weekday === 5) {
    await once(db, ctx, 'check_in', nextMonday, () =>
      mail('Anything new next week?', `Add any new photos and they can be in next week's drafts:\n${deps.appUrl}/posts\n\nNothing new is fine.`),
    )
  }

  // At the weekend: draft next week. Monday to Wednesday: catch up on anything missed.
  const weekend = weekday === 6 || weekday === 0
  if (!weekend && weekday > 3) return
  const monday = weekend ? nextMonday : mondayOf(today)
  let failed = 0
  // At most once an hour, so an outage cannot use up the daily AI allowance.
  if (deps.writer && (await allow(db, `weekly:${ctx.businessId}`, 1, 3_600_000, now))) {
    const slots = slotsBetween(business, monday, 7)
    const limit = deps.weeklyLimit ? await deps.weeklyLimit(ctx) : 7
    failed = (await draftSlots(db, { writer: deps.writer, storage: deps.storage }, ctx, { slots, limit }, now)).failed
  }
  const waiting = await listPosts(db, ctx, ['PENDING_APPROVAL', 'HELD'])
  if (waiting.some((p) => p.source === 'weekly' && p.weekStart === monday)) {
    await once(db, ctx, 'review', monday, () =>
      mail('Your posts are ready to review', `Nothing is published until you approve it:\n${deps.appUrl}/posts`),
    )
  }
  if (failed) {
    await once(db, ctx, 'draft_failed', monday, () =>
      mail('Some drafts could not be written', `You can write them yourself or try again:\n${deps.appUrl}/posts`),
    )
  }
}

async function holidays(db: Db, deps: JobDeps, { ctx, email }: Owner, now: Date): Promise<void> {
  if (!deps.writer || !deps.illustrator) return
  // At most once an hour, so a failing picture is not asked for over and over.
  if (!(await allow(db, `holiday:${ctx.businessId}`, 1, 3_600_000, now))) return
  const made = await draftHolidays(db, { writer: deps.writer, illustrator: deps.illustrator, storage: deps.storage }, ctx, now)
  const day = now.toISOString().slice(0, 10)
  if (made.created) {
    await once(db, ctx, 'holiday', day, () =>
      deps.mailer.send(email, 'Your holiday post is ready to review', `Nothing is published until you approve it:\n${deps.appUrl}/posts`),
    )
  }
  if (made.problem === 'picture' || made.problem === 'text') {
    await once(db, ctx, 'holiday_failed', day, () =>
      deps.mailer.send(email, 'A holiday post could not be made', `You can try again from your Posts page:\n${deps.appUrl}/posts`),
    )
  }
}

async function remind(db: Db, deps: JobDeps, { ctx, email }: Owner, now: Date): Promise<void> {
  const waiting = await listPosts(db, ctx, ['PENDING_APPROVAL', 'HELD'])
  const soon = waiting.find(
    (p) => p.source === 'weekly' && p.scheduledAt > now && p.scheduledAt.getTime() - now.getTime() <= 24 * 3_600_000,
  )
  if (!soon?.weekStart) return
  await once(db, ctx, 'reminder', soon.weekStart, () =>
    deps.mailer.send(email, 'Your posts are waiting for approval', `A post expires if it is not approved in time:\n${deps.appUrl}/posts`),
  )
}

async function connectionOf(db: Db, ctx: TenantContext) {
  const [row] = await db
    .select({ status: pageConnections.status, connectedAt: pageConnections.connectedAt })
    .from(pageConnections)
    .where(eq(pageConnections.businessId, ctx.businessId))
  return row
}

const planIncludes = async (deps: JobDeps, ctx: TenantContext) => (deps.allowed ? deps.allowed(ctx) : true)

/** Time-critical work: expiry, checking unknown outcomes and publishing what is due. */
async function publishing(db: Db, deps: JobDeps, { ctx, email }: Owner, clock: () => Date): Promise<void> {
  await expirePosts(db, ctx, clock())
  const connection = await connectionOf(db, ctx)
  if (!connection) return
  if (deps.meta && deps.key) {
    const post = { meta: deps.meta, key: deps.key, storage: deps.storage }
    // Checking what already happened is always allowed.
    await recoverUnknown(db, post, ctx, clock())
    if (connection.status === 'active' && (await planIncludes(deps, ctx))) {
      const now = clock()
      for (const due of (await listPosts(db, ctx, ['APPROVED'])).filter((p) => p.scheduledAt <= now)) {
        // Asked again for each post: an offer may have ended while we were working.
        await publishPost(db, post, ctx, due.id, clock())
      }
    }
  }
  const problems = await listPosts(db, ctx, ['FAILED', 'HELD'])
  for (const post of problems.filter((p) => p.status === 'FAILED' || p.attempts > 0)) {
    await once(db, ctx, 'problem', `${post.id}:${post.attempts}`, () =>
      deps.mailer.send(email, 'A post could not be published', `Please look at it:\n${deps.appUrl}/posts`),
    )
  }
  if ((await connectionOf(db, ctx))?.status === 'needs_reconnect') {
    await once(db, ctx, 'reconnect', connection.connectedAt.toISOString(), () =>
      deps.mailer.send(email, 'Reconnect your Facebook Page', `Publishing is paused until you reconnect:\n${deps.appUrl}/connect`),
    )
  }
}

/** Everything that may be slow: replies, drafts and reminders. */
async function content(db: Db, deps: JobDeps, owner: Owner, clock: () => Date): Promise<void> {
  const { ctx } = owner
  if (!(await connectionOf(db, ctx)) || !(await planIncludes(deps, ctx))) return
  if (deps.inbox && deps.meta && deps.key) {
    await processInbox(db, { meta: deps.meta, key: deps.key, writer: deps.writer }, ctx, clock())
  }
  await weekly(db, deps, owner, clock())
  await holidays(db, deps, owner, clock())
  await remind(db, deps, owner, clock())
}

async function forEachBusiness(db: Db, deps: JobDeps, work: (owner: Owner) => Promise<void>): Promise<void> {
  // The owner connection lists who to work for; all work on their data then runs as the tenant.
  const owners = await db
    .select({ userId: memberships.userId, businessId: memberships.businessId, email: users.email })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
  const log = deps.log ?? console.error
  for (const { email, ...ctx } of owners) {
    try {
      await work({ ctx, email })
    } catch (error) {
      // The error text may hold personal data, so only its kind is logged.
      log(`Job failed for business ${ctx.businessId}: ${explain(error)}`)
    }
  }
}

const asClock = (time?: Date | (() => Date)) => (typeof time === 'function' ? time : () => time ?? new Date())

export async function runPublishing(db: Db, deps: JobDeps, time?: Date | (() => Date)): Promise<void> {
  const clock = asClock(time)
  await forEachBusiness(db, deps, (owner) => publishing(db, deps, owner, clock))
}

export async function runContent(db: Db, deps: JobDeps, time?: Date | (() => Date)): Promise<void> {
  const clock = asClock(time)
  await purgeExpired(db, clock())
  await purgeInbox(db, clock())
  await forEachBusiness(db, deps, (owner) => content(db, deps, owner, clock))
}

/** One pass over every business. Safe to run as often as wanted. */
export async function runJobs(db: Db, deps: JobDeps, time?: Date | (() => Date)): Promise<void> {
  await runPublishing(db, deps, time)
  await runContent(db, deps, time)
}
