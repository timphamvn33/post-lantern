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
import { processInbox, purgeInbox, syncInbox } from '@/inbox/inbox'
import type { Mailer } from '@/mail/mailer'
import type { MetaClient } from '@/meta/client'
import type { PhotoStorage } from '@/photos/storage'
import { draftHolidays } from '@/posts/holidays'
import { claimStale, reminders, writePlanned } from '@/posts/plan'
import { listPosts } from '@/posts/posts'
import { expirePosts, publishPost, recoverUnknown } from '@/posts/publish'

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

/** The day before: what still needs the owner, and what will go out unasked. */
async function remind(db: Db, deps: JobDeps, { ctx, email }: Owner, now: Date): Promise<void> {
  const [business] = await withTenant(db, ctx, (tx) => tx.select().from(businesses).where(eq(businesses.id, ctx.businessId)))
  if (business.stoppedAt) return
  const { waiting, going } = await reminders(db, ctx, now)
  // One email for each day that has posts.
  const days = (list: typeof waiting) => new Set(list.map((p) => todayIn(business.timezone, p.scheduledAt)))
  for (const day of days(waiting)) {
    await once(db, ctx, 'reminder', day, () =>
      deps.mailer.send(email, 'Your posts are waiting for approval', `A post that is not approved in time is not published:\n${deps.appUrl}/posts`),
    )
  }
  if (!business.autoApprove) return
  for (const day of days(going)) {
    await once(db, ctx, 'tomorrow', day, () =>
      deps.mailer.send(email, 'Posts go out in the next day', `To change or cancel them:\n${deps.appUrl}/posts`),
    )
  }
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

/** Everything that may be slow: replies, holiday drafts and reminders. */
async function content(db: Db, deps: JobDeps, owner: Owner, clock: () => Date): Promise<void> {
  const { ctx } = owner
  // Boxes can be planned before a Page is connected, so this comes first.
  if (deps.writer) {
    for (const id of await claimStale(db, ctx, clock())) await writePlanned(db, { writer: deps.writer, storage: deps.storage }, ctx, id, clock())
  }
  if (!(await connectionOf(db, ctx)) || !(await planIncludes(deps, ctx))) return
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

/** Facebook limits how often a Page may be read, so it is read about once a minute, and left alone when busy. */
const CHECK_EVERY_MS = 55_000
const BUSY_WAIT_MS = 15 * 60_000

async function inbox(db: Db, deps: JobDeps, { ctx }: Owner, clock: () => Date): Promise<void> {
  if (!deps.inbox || !deps.meta || !deps.key) return
  const [connection] = await db
    .select({ status: pageConnections.status, checkedAt: pageConnections.inboxCheckedAt, problem: pageConnections.inboxProblem })
    .from(pageConnections)
    .where(eq(pageConnections.businessId, ctx.businessId))
  if (connection?.status !== 'active' || !(await planIncludes(deps, ctx))) return
  const now = clock()
  const wait = connection.problem === 'busy' ? BUSY_WAIT_MS : CHECK_EVERY_MS
  if (!connection.checkedAt || now.getTime() - connection.checkedAt.getTime() >= wait) {
    await syncInbox(db, { meta: deps.meta, key: deps.key }, ctx, now)
  }
  await processInbox(db, { meta: deps.meta, key: deps.key, writer: deps.writer }, ctx, clock())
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

/** Comments and messages: read them from the Page and draft replies. */
export async function runInbox(db: Db, deps: JobDeps, time?: Date | (() => Date)): Promise<void> {
  const clock = asClock(time)
  await forEachBusiness(db, deps, (owner) => inbox(db, deps, owner, clock))
}

/** One pass over every business. Safe to run as often as wanted. */
export async function runJobs(db: Db, deps: JobDeps, time?: Date | (() => Date)): Promise<void> {
  await runPublishing(db, deps, time)
  await runContent(db, deps, time)
  await runInbox(db, deps, time)
}
