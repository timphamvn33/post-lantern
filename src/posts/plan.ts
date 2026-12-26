import { and, eq, gt, inArray, lte, ne, notInArray } from 'drizzle-orm'
import { WriterError, type Writer } from '@/ai/writer'
import { audit } from '@/db/audit'
import type { Db } from '@/db/client'
import { businesses, photos, posts } from '@/db/schema'
import { withTenant, type TenantContext } from '@/db/tenant'
import { todayIn } from '@/facts/money'
import type { PhotoStorage } from '@/photos/storage'
import { aiBlock, compose, material } from './draft'
import { HOLIDAYS } from './holidays'
import { approvePost, createPost, editPost, getPost, OPEN_STATES, sendDraft, type Post } from './posts'
import { addDays, mondayOf, timeIn, zonedToUtc } from './time'

/** One week, two weeks or a month. */
export const PLAN_DAYS = [7, 14, 30]
/** States in which a post takes up its hour. */
const TAKEN = [...OPEN_STATES, 'PUBLISHING', 'PUBLISHED', 'UNKNOWN']
/** Days worth a post, to remind the owner. Only HOLIDAYS are drafted by the AI. */
const REMINDERS = [...HOLIDAYS, { name: "New Year's Eve", on: (year: number) => `${year}-12-31` }]

export const reminderFor = (date: string) => REMINDERS.find((h) => h.on(Number(date.slice(0, 4))) === date)?.name

export function planWindow(timezone: string, days: number, now = new Date()): string[] {
  const today = todayIn(timezone, now)
  return Array.from({ length: days }, (_, i) => addDays(today, i))
}

const businessOf = async (db: Db, ctx: TenantContext) =>
  (await withTenant(db, ctx, (tx) => tx.select().from(businesses).where(eq(businesses.id, ctx.businessId))))[0]

/** Posts that take up an hour, from two days back so that all of today is included. */
const takenPosts = (db: Db, ctx: TenantContext, now: Date) =>
  withTenant(db, ctx, (tx) =>
    tx
      .select()
      .from(posts)
      .where(and(
        eq(posts.businessId, ctx.businessId),
        inArray(posts.status, TAKEN),
        gt(posts.scheduledAt, new Date(now.getTime() - 2 * 86_400_000)),
      )),
  )

/** Planned posts in each week that has any, by the Monday it starts on. */
export async function weekCounts(db: Db, ctx: TenantContext, now = new Date(), except?: string): Promise<Record<string, number>> {
  const { timezone } = await businessOf(db, ctx)
  const rows = await withTenant(db, ctx, (tx) =>
    tx
      .select({ at: posts.scheduledAt })
      .from(posts)
      .where(and(
        eq(posts.businessId, ctx.businessId),
        eq(posts.source, 'plan'),
        inArray(posts.status, TAKEN),
        // Far enough back to include all of this week.
        gt(posts.scheduledAt, new Date(now.getTime() - 8 * 86_400_000)),
        except ? ne(posts.id, except) : undefined,
      )),
  )
  const counts: Record<string, number> = {}
  for (const { at } of rows) {
    const week = mondayOf(todayIn(timezone, at))
    if (week >= mondayOf(todayIn(timezone, now))) counts[week] = (counts[week] ?? 0) + 1
  }
  return counts
}

export type PlanInput = {
  /** Set when changing a box that is already filled. */
  id?: string
  date: string
  time: string
  /** The period on screen, which the date must be in. */
  days: number
  text: string
  useAi: boolean
  photoId?: string | null
}

export type PlanResult =
  | { ok: true; post: Post }
  | { ok: false; reason: 'window' | 'time' | 'past' | 'empty' | 'taken' | 'week_full' | 'not_found' | 'no_ai' | 'no_consent' | 'ai_limit' | 'ai_failed' }

/** Fills or changes one box of the table. */
export async function savePlanned(
  db: Db,
  deps: { writer: Writer | null; storage: PhotoStorage },
  ctx: TenantContext,
  input: PlanInput,
  options: { limit?: number } = {},
  now = new Date(),
): Promise<PlanResult> {
  const no = (reason: Extract<PlanResult, { ok: false }>['reason']) => ({ ok: false as const, reason })
  const before = input.id ? await getPost(db, ctx, input.id) : null
  if (input.id && (!before || !OPEN_STATES.includes(before.status))) return no('not_found')
  const { timezone } = await businessOf(db, ctx)
  if (!PLAN_DAYS.includes(input.days) || !planWindow(timezone, input.days, now).includes(input.date)) return no('window')
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(input.time)) return no('time')
  const at = zonedToUtc(input.date, input.time, timezone)
  // A box left as it was keeps its time, even if that has just passed.
  const moved = !before || at.getTime() !== before.scheduledAt.getTime()
  if (moved && at <= now) return no('past')

  const hour = input.time.slice(0, 2)
  const others = (await takenPosts(db, ctx, now)).filter((p) => p.id !== input.id)
  const inHour = (p: Post) => todayIn(timezone, p.scheduledAt) === input.date && timeIn(timezone, p.scheduledAt).startsWith(hour)
  if (moved && others.some(inHour)) return no('taken')
  const isPlan = !before || before.source === 'plan'
  if (isPlan && options.limit !== undefined) {
    const counts = await weekCounts(db, ctx, now, input.id)
    if ((counts[mondayOf(input.date)] ?? 0) >= options.limit) return no('week_full')
  }

  const text = input.text.trim()
  const photoId = input.photoId || null
  let written: { message: string; extraWarnings?: Parameters<typeof createPost>[2]['extraWarnings'] } = { message: text }
  if (input.useAi) {
    if (!deps.writer) return no('no_ai')
    const block = await aiBlock(db, ctx, now)
    if (block) return no(block)
    try {
      written = await compose(deps.writer, await material(db, ctx, at), {
        photo: await pictureOf(db, deps.storage, ctx, photoId), at, note: text || null, topic: null,
      })
    } catch (error) {
      if (!(error instanceof WriterError)) throw error
      return no('ai_failed')
    }
  } else if (!text) return no('empty')

  const slotKey = `plan:${input.date}:${hour}`
  // A post that no longer takes up this hour may still hold its key.
  if (isPlan && moved) {
    await withTenant(db, ctx, (tx) =>
      tx.update(posts).set({ slotKey: null }).where(and(eq(posts.businessId, ctx.businessId), eq(posts.slotKey, slotKey), notInArray(posts.status, TAKEN))),
    )
  }
  if (!before) {
    const post = await createPost(
      db, ctx,
      { source: 'plan', draft: true, scheduledAt: at, slotKey, photoId, note: input.useAi ? text || null : null, ...written },
      now,
    )
    return { ok: true, post }
  }
  // Nothing changed, so an approval stays.
  if (!moved && written.message === before.message && photoId === before.photoId) return { ok: true, post: before }
  const change = { ...written, photoId, scheduledAt: moved ? at : undefined }
  if (!(await editPost(db, ctx, before.id, change, now))) return no('not_found')
  const extra = { ...(input.useAi && { note: text || null }), ...(isPlan && moved && { slotKey }) }
  if (Object.keys(extra).length) {
    await withTenant(db, ctx, (tx) => tx.update(posts).set(extra).where(and(eq(posts.id, before.id), eq(posts.businessId, ctx.businessId))))
  }
  return { ok: true, post: (await getPost(db, ctx, before.id))! }
}

/** The AI is sent pictures only: a video is for the owner to watch before approving. */
async function pictureOf(db: Db, storage: PhotoStorage, ctx: TenantContext, photoId: string | null): Promise<Buffer | null> {
  if (!photoId) return null
  const rows = await withTenant(db, ctx, (tx) => tx.select().from(photos).where(eq(photos.businessId, ctx.businessId)))
  const row = rows.find((p) => p.id === photoId)
  return row?.kind === 'photo' ? storage.get(row.storageKey) : null
}

/**
 * Sends the planned posts of the ticked days for approval. If the owner chose not to be asked,
 * those with nothing to check are approved too.
 */
export async function sendPlan(
  db: Db,
  ctx: TenantContext,
  input: { days: number; offDates: string[] },
  now = new Date(),
): Promise<{ sent: number; approved: number }> {
  const result = { sent: 0, approved: 0 }
  const business = await businessOf(db, ctx)
  if (business.stoppedAt || !PLAN_DAYS.includes(input.days)) return result
  const ticked = new Set(planWindow(business.timezone, input.days, now).filter((d) => !input.offDates.includes(d)))
  const drafts = (await takenPosts(db, ctx, now)).filter(
    (p) => p.status === 'DRAFT' && p.scheduledAt > now && ticked.has(todayIn(business.timezone, p.scheduledAt)),
  )
  for (const post of drafts) {
    const warnings = await sendDraft(db, ctx, post.id, now)
    if (!warnings) continue
    result.sent++
    if (business.autoApprove && !warnings.length && (await approvePost(db, ctx, post.id, {}, now)) === 'approved') result.approved++
  }
  return result
}

export async function setAutoApprove(db: Db, ctx: TenantContext, on: boolean): Promise<void> {
  await withTenant(db, ctx, async (tx) => {
    await tx.update(businesses).set({ autoApprove: on }).where(eq(businesses.id, ctx.businessId))
    await audit(tx, { ...ctx, action: on ? 'auto_approve.on' : 'auto_approve.off' })
  })
}

/** Planned and holiday posts due within a day: those still needing the owner, and those that will go out. */
export async function reminders(db: Db, ctx: TenantContext, now = new Date()): Promise<{ waiting: Post[]; going: Post[] }> {
  const due = await withTenant(db, ctx, (tx) =>
    tx
      .select()
      .from(posts)
      .where(and(
        eq(posts.businessId, ctx.businessId),
        inArray(posts.source, ['plan', 'holiday', 'weekly']),
        inArray(posts.status, ['DRAFT', 'PENDING_APPROVAL', 'HELD', 'APPROVED']),
        gt(posts.scheduledAt, now),
        lte(posts.scheduledAt, new Date(now.getTime() + 24 * 3_600_000)),
      )),
  )
  return { waiting: due.filter((p) => p.status !== 'APPROVED'), going: due.filter((p) => p.status === 'APPROVED') }
}
