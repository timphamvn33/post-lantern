import { createHash } from 'node:crypto'
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import { audit } from '@/db/audit'
import type { Db } from '@/db/client'
import { businesses, facts, photos, posts, type Warning } from '@/db/schema'
import { withTenant, type TenantContext } from '@/db/tenant'
import { todayIn } from '@/facts/money'
import { checkPost } from './check'
import { momentOn, timeIn } from './time'

export type Post = typeof posts.$inferSelect
export type ApproveResult = 'approved' | 'needs_decision' | 'held' | 'too_late' | 'changed' | 'not_found' | 'bad_date'

export const LATE_LIMIT_MS = 24 * 3_600_000
/** States in which the post has not reached Facebook and may still be changed. */
export const OPEN_STATES = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'HELD', 'FAILED']
// Warnings that code cannot recompute from the text, so they survive a re-check.
const KEPT_CODES = ['claim', 'photo']

const validId = (id: string) => z.uuid().safeParse(id).success
const mine = (ctx: TenantContext, id: string) => and(eq(posts.id, id), eq(posts.businessId, ctx.businessId))

/** Changes whenever what the owner sees changes. */
export function postVersion(post: Pick<Post, 'message' | 'photoId' | 'warnings'>): string {
  const seen = JSON.stringify([post.message, post.photoId, post.warnings.map((w) => w.text).sort()])
  return createHash('sha256').update(seen).digest('hex').slice(0, 16)
}

export async function getPost(db: Db, ctx: TenantContext, id: string): Promise<Post | null> {
  if (!validId(id)) return null
  const [row] = await withTenant(db, ctx, (tx) => tx.select().from(posts).where(mine(ctx, id)))
  return row ?? null
}

export async function listPosts(db: Db, ctx: TenantContext, states: string[], newestFirst = false): Promise<Post[]> {
  return withTenant(db, ctx, (tx) =>
    tx
      .select()
      .from(posts)
      .where(and(eq(posts.businessId, ctx.businessId), inArray(posts.status, states)))
      .orderBy(newestFirst ? desc(posts.scheduledAt) : asc(posts.scheduledAt))
      .limit(100),
  )
}

/** Findings that still hold a post: it cannot be published as it is. */
const UNFIT = ['empty', 'length']

/** Runs the code check against the facts that will be current at `at`. */
export async function checkText(db: Db, ctx: TenantContext, message: string, at: Date): Promise<Warning[]> {
  return withTenant(db, ctx, async (tx) => {
    const [business] = await tx.select().from(businesses).where(eq(businesses.id, ctx.businessId))
    const rows = await tx.select().from(facts).where(eq(facts.businessId, ctx.businessId))
    const found = checkPost(message, {
      facts: rows,
      business: { hours: business.hours, about: `${business.name}. ${business.description} ${business.services}` },
      timezone: business.timezone,
      at,
    })
    // There is no page for confirming prices and offers at present, so the owner decides.
    return found.map((w) =>
      w.level === 'warn' || UNFIT.includes(w.code)
        ? w
        : { level: 'warn' as const, code: w.code, text: `Check this before you approve: ${w.text.match(/"[^"]*"/)?.[0] ?? w.text}` },
    )
  })
}

const blocked = (warnings: Warning[]) => warnings.some((w) => w.level === 'block')

async function ownPhotoId(db: Db, ctx: TenantContext, photoId: string | null | undefined): Promise<string | null> {
  if (!photoId || !validId(photoId)) return null
  const [row] = await withTenant(db, ctx, (tx) =>
    tx.select({ id: photos.id }).from(photos).where(and(eq(photos.id, photoId), eq(photos.businessId, ctx.businessId))),
  )
  return row?.id ?? null
}

export type NewPost = {
  note?: string | null
  source: 'weekly' | 'now' | 'holiday' | 'plan'
  /** Planned, but not yet sent for approval. */
  draft?: boolean
  message: string
  scheduledAt: Date
  photoId?: string | null
  weekStart?: string
  slotKey?: string
  extraWarnings?: Warning[]
}

/** Returns the new post, or the one already in that slot. */
export async function createPost(db: Db, ctx: TenantContext, input: NewPost, now = new Date()): Promise<Post> {
  const at = input.scheduledAt > now ? input.scheduledAt : now
  const warnings = [...(await checkText(db, ctx, input.message, at)), ...(input.extraWarnings ?? [])]
  const photoId = await ownPhotoId(db, ctx, input.photoId)
  return withTenant(db, ctx, async (tx) => {
    const [row] = await tx
      .insert(posts)
      .values({
        businessId: ctx.businessId,
        source: input.source,
        weekStart: input.weekStart,
        slotKey: input.slotKey,
        status: input.draft ? 'DRAFT' : blocked(warnings) ? 'HELD' : 'PENDING_APPROVAL',
        message: input.message,
        note: input.note,
        photoId,
        scheduledAt: input.scheduledAt,
        warnings,
        photoFlag: (input.extraWarnings ?? []).some((w) => w.code === 'photo'),
      })
      .onConflictDoNothing()
      .returning()
    if (row) {
      await audit(tx, { ...ctx, action: 'post.created', targetId: row.id })
      return row
    }
    const [existing] = await tx
      .select()
      .from(posts)
      .where(and(eq(posts.businessId, ctx.businessId), eq(posts.slotKey, input.slotKey!)))
    return existing
  })
}

async function recheck(db: Db, ctx: TenantContext, post: Post, now: Date): Promise<Warning[]> {
  const at = post.scheduledAt > now ? post.scheduledAt : now
  return [...(await checkText(db, ctx, post.message, at)), ...post.warnings.filter((w) => KEPT_CODES.includes(w.code))]
}

/** Sends a planned post for approval, checked against what is true today. */
export async function sendDraft(db: Db, ctx: TenantContext, id: string, now = new Date()): Promise<Warning[] | null> {
  const post = await getPost(db, ctx, id)
  if (!post || post.status !== 'DRAFT' || post.writingAt || post.error) return null
  const warnings = await recheck(db, ctx, post, now)
  const rows = await withTenant(db, ctx, (tx) =>
    tx
      .update(posts)
      .set({ warnings, status: blocked(warnings) ? 'HELD' : 'PENDING_APPROVAL' })
      .where(and(mine(ctx, id), eq(posts.status, 'DRAFT'), eq(posts.message, post.message)))
      .returning({ id: posts.id }),
  )
  return rows.length ? warnings : null
}

export async function approvePost(
  db: Db,
  ctx: TenantContext,
  id: string,
  options: { acknowledged?: boolean; version?: string; message?: string; date?: string },
  now = new Date(),
): Promise<ApproveResult> {
  let post = await getPost(db, ctx, id)
  if (!post || !['PENDING_APPROVAL', 'HELD', 'FAILED'].includes(post.status)) return 'not_found'
  if (post.writingAt || (options.version !== undefined && options.version !== postVersion(post))) return 'changed'
  let acknowledged = options.acknowledged
  // The words on screen are the ones being approved, so changes not yet saved are saved first.
  const message = options.message ?? post.message
  const moved = options.date ? await movedTo(db, ctx, post, options.date, now) : undefined
  if (moved === null) return 'bad_date'
  if (message !== post.message || moved) {
    const seen = new Set(post.warnings.map((w) => w.text))
    if (!(await editPost(db, ctx, id, { message, scheduledAt: moved }, now))) return 'not_found'
    post = (await getPost(db, ctx, id))!
    // The tick was for the warnings that were shown, not for ones the new words raise.
    acknowledged &&= post.warnings.every((w) => seen.has(w.text))
  }
  const retry = post.status === 'FAILED'
  if (!retry && post.scheduledAt.getTime() < now.getTime() - LATE_LIMIT_MS) return 'too_late'

  const warnings = await recheck(db, ctx, post, now)
  const result: ApproveResult = blocked(warnings)
    ? 'held'
    : warnings.length > 0 && !acknowledged
      ? 'needs_decision'
      : 'approved'

  return withTenant(db, ctx, async (tx) => {
    const updated = await tx
      .update(posts)
      .set({
        warnings,
        status: result === 'held' ? 'HELD' : result === 'approved' ? 'APPROVED' : 'PENDING_APPROVAL',
        ...(result === 'approved' && {
          approvedAt: now,
          approvedBy: ctx.userId,
          attempts: 0,
          error: null,
          // A retry goes out now rather than at a time that has passed.
          scheduledAt: retry && post.scheduledAt < now ? now : post.scheduledAt,
        }),
      })
      // Only if nothing changed it in the meantime.
      .where(and(mine(ctx, id), eq(posts.status, post.status), eq(posts.message, post.message)))
      .returning({ id: posts.id })
    if (updated.length === 0) return 'changed'
    if (result === 'approved') await audit(tx, { ...ctx, action: 'post.approved', targetId: id })
    return result
  })
}

/** For the day shown on screen: undefined if it is the post's own day, null if it cannot be used. */
export async function movedTo(db: Db, ctx: TenantContext, post: Post, date: string, now = new Date()): Promise<Date | null | undefined> {
  const [business] = await withTenant(db, ctx, (tx) => tx.select().from(businesses).where(eq(businesses.id, ctx.businessId)))
  if (date === todayIn(business.timezone, post.scheduledAt)) return undefined
  // Only the day changes: the time of day is the post's own.
  const postingTime = timeIn(business.timezone, post.scheduledAt)
  return momentOn(date, { ...business, postingTime }, todayIn(business.timezone, now), now)
}

/** Approves the drafts that need no decision. Returns how many. */
export async function approveAll(
  db: Db,
  ctx: TenantContext,
  now = new Date(),
  /** "id:version" of each draft the owner was shown. */
  shown?: string[],
): Promise<number> {
  let approved = 0
  for (const post of await listPosts(db, ctx, ['PENDING_APPROVAL'])) {
    if (post.warnings.length > 0 || (shown && !shown.includes(`${post.id}:${postVersion(post)}`))) continue
    if ((await approvePost(db, ctx, post.id, {}, now)) === 'approved') approved++
  }
  return approved
}

/** Any change removes the approval. */
export async function editPost(
  db: Db,
  ctx: TenantContext,
  id: string,
  change: { message: string; photoId?: string | null; extraWarnings?: Warning[]; scheduledAt?: Date },
  now = new Date(),
): Promise<boolean> {
  const post = await getPost(db, ctx, id)
  if (!post || !OPEN_STATES.includes(post.status)) return false
  const photoId = change.photoId === undefined ? post.photoId : await ownPhotoId(db, ctx, change.photoId)
  // The photo warning belongs to the photo, so it goes when the photo does.
  const fresh = change.extraWarnings ?? []
  const photoFlag = fresh.some((w) => w.code === 'photo') || (post.photoFlag && photoId === post.photoId)
  const chosen = change.scheduledAt ?? post.scheduledAt
  const at = chosen > now ? chosen : now
  const warnings = [
    ...(await checkText(db, ctx, change.message, at)),
    ...fresh,
    // What the AI could not support is still in words that have not changed.
    ...(change.message === post.message && !fresh.length ? post.warnings.filter((w) => w.code === 'claim') : []),
    // A rewrite brings its own photo warning; an owner's edit keeps the earlier one.
    ...(photoFlag && !fresh.some((w) => w.code === 'photo') ? post.warnings.filter((w) => w.code === 'photo') : []),
  ]
  return withTenant(db, ctx, async (tx) => {
    const rows = await tx
      .update(posts)
      .set({
        // Its time has passed, so it gets a day's grace instead of expiring at once.
        ...(post.scheduledAt <= now && !change.scheduledAt && { source: 'now', scheduledAt: now }),
        ...(change.scheduledAt && { scheduledAt: change.scheduledAt }),
        // A planned post that moves gives up its box.
        ...(change.scheduledAt && post.slotKey?.startsWith('plan:') && { slotKey: null }),
        message: change.message,
        photoId,
        photoFlag,
        warnings,
        status: post.status === 'DRAFT' ? 'DRAFT' : blocked(warnings) ? 'HELD' : 'PENDING_APPROVAL',
        approvedAt: null,
        approvedBy: null,
      })
      .where(and(mine(ctx, id), inArray(posts.status, OPEN_STATES)))
      .returning({ id: posts.id })
    if (rows.length) await audit(tx, { ...ctx, action: 'post.edited', targetId: id })
    return rows.length > 0
  })
}

export async function cancelPost(db: Db, ctx: TenantContext, id: string): Promise<boolean> {
  if (!validId(id)) return false
  return withTenant(db, ctx, async (tx) => {
    const rows = await tx
      .update(posts)
      // A planned box is free again; a holiday keeps its key so it is not drafted again.
      .set({ status: 'CANCELLED', approvedAt: null, approvedBy: null, slotKey: sql`case when ${posts.slotKey} like 'plan:%' then null else ${posts.slotKey} end` })
      .where(and(mine(ctx, id), inArray(posts.status, OPEN_STATES)))
      .returning({ id: posts.id })
    if (rows.length) await audit(tx, { ...ctx, action: 'post.cancelled', targetId: id })
    return rows.length > 0
  })
}

/** Pause or stop: nothing not yet published will go out, and no new drafts are made. */
export async function stopPosting(db: Db, ctx: TenantContext, now = new Date()): Promise<void> {
  await withTenant(db, ctx, async (tx) => {
    await tx.update(businesses).set({ stoppedAt: now }).where(eq(businesses.id, ctx.businessId))
    await tx
      .update(posts)
      // The slot is freed so starting again can fill it.
      .set({ status: 'CANCELLED', approvedAt: null, approvedBy: null, slotKey: sql`null` })
      .where(and(eq(posts.businessId, ctx.businessId), inArray(posts.status, OPEN_STATES)))
    await audit(tx, { ...ctx, action: 'posting.stopped' })
  })
}

export async function startPosting(db: Db, ctx: TenantContext): Promise<void> {
  await withTenant(db, ctx, async (tx) => {
    await tx.update(businesses).set({ stoppedAt: null }).where(eq(businesses.id, ctx.businessId))
    await audit(tx, { ...ctx, action: 'posting.started' })
  })
}
