import { and, eq, gt, inArray, lt, lte, ne, notInArray } from 'drizzle-orm'
import { WriterError, type Writer } from '@/ai/writer'
import { audit } from '@/db/audit'
import type { Db } from '@/db/client'
import { businesses, photos, posts } from '@/db/schema'
import { withTenant, type TenantContext } from '@/db/tenant'
import { todayIn } from '@/facts/money'
import type { PhotoStorage } from '@/photos/storage'
import { aiBlock, compose, material } from './draft'
import { HOLIDAYS } from './holidays'
import { approvePost, createPost, editPost, getPost, OPEN_STATES, postVersion, sendDraft, type Post } from './posts'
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
  deps: { writer: Writer | null; storage?: PhotoStorage },
  ctx: TenantContext,
  input: PlanInput,
  options: { limit?: number; keepError?: boolean } = {},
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
  // Compared to the minute, which is all the owner can set.
  const minute = (d: Date) => Math.floor(d.getTime() / 60_000)
  const moved = !before || minute(at) !== minute(before.scheduledAt)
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
  if (input.useAi) {
    if (!deps.writer) return no('no_ai')
    const block = await aiBlock(db, ctx, now)
    if (block) return no(block)
  } else if (!text) return no('empty')

  const slotKey = `plan:${input.date}:${hour}`
  // A post that no longer takes up this hour may still hold its key.
  if (isPlan && moved) {
    await withTenant(db, ctx, (tx) =>
      tx.update(posts).set({ slotKey: null }).where(and(eq(posts.businessId, ctx.businessId), eq(posts.slotKey, slotKey), notInArray(posts.status, TAKEN))),
    )
  }
  // The box is saved now. When the AI is to write it, that follows: see writePlanned.
  const writing = input.useAi ? { writingAt: now, note: text || null, error: null } : {}
  if (!before) {
    const post = await createPost(db, ctx, { source: 'plan', draft: true, scheduledAt: at, slotKey, photoId, message: text }, now)
    if (input.useAi) await mark(db, ctx, post.id, writing)
    return { ok: true, post: (await getPost(db, ctx, post.id))! }
  }
  const message = input.useAi ? before.message : text
  // Nothing changed, so an approval stays.
  const same = !input.useAi && !moved && message === before.message && photoId === before.photoId
  if (!same && !(await editPost(db, ctx, before.id, { message, photoId, scheduledAt: moved ? at : undefined }, now))) return no('not_found')
  const extra = {
    ...writing,
    // The owner has looked at it and saved, so an earlier failure no longer holds it back.
    ...(!input.useAi && !options.keepError && { error: null, writingAt: null }),
    ...(isPlan && moved && { slotKey }),
  }
  if (Object.keys(extra).length) await mark(db, ctx, before.id, extra)
  return { ok: true, post: (await getPost(db, ctx, before.id))! }
}

const mark = (db: Db, ctx: TenantContext, id: string, values: Partial<Post>) =>
  withTenant(db, ctx, (tx) => tx.update(posts).set(values).where(and(eq(posts.id, id), eq(posts.businessId, ctx.businessId))))

const NOT_WRITTEN = 'The AI could not write this one. Try again, or write it yourself.'

/** Writes a box that was saved for the AI. Safe to call for one that no longer needs it. */
export async function writePlanned(
  db: Db,
  deps: { writer: Writer; storage: PhotoStorage },
  ctx: TenantContext,
  id: string,
  now = new Date(),
): Promise<void> {
  const post = await getPost(db, ctx, id)
  if (!post?.writingAt || !OPEN_STATES.includes(post.status)) return
  try {
    const at = post.scheduledAt > now ? post.scheduledAt : now
    const written = await compose(deps.writer, await material(db, ctx, at), {
      photo: await pictureOf(db, deps.storage, ctx, post.photoId), at, note: post.note, topic: null,
    })
    // Read again: the owner may have changed or removed it while the AI worked.
    const current = await getPost(db, ctx, id)
    if (current?.writingAt?.getTime() !== post.writingAt.getTime()) return
    if (await editPost(db, ctx, id, written, now)) await mark(db, ctx, id, { writingAt: null, error: null })
  } catch (error) {
    await mark(db, ctx, id, { writingAt: null, error: NOT_WRITTEN })
    if (!(error instanceof WriterError)) throw error
  }
}

/** Boxes left unwritten, by a restart for one. Claiming them stops two workers writing the same one. */
export async function claimStale(db: Db, ctx: TenantContext, now = new Date()): Promise<string[]> {
  const rows = await withTenant(db, ctx, (tx) =>
    tx
      .update(posts)
      .set({ writingAt: now })
      .where(and(
        eq(posts.businessId, ctx.businessId),
        inArray(posts.status, OPEN_STATES),
        lt(posts.writingAt, new Date(now.getTime() - 3 * 60_000)),
      ))
      .returning({ id: posts.id }),
  )
  return rows.map((r) => r.id)
}

/** "Approve" in the pop-up: what is on screen is saved first, then approved. Returns a status word. */
export async function approvePlanned(
  db: Db,
  ctx: TenantContext,
  input: Omit<PlanInput, 'useAi' | 'id'> & { id: string; version?: string; acknowledged?: boolean },
  options: { limit?: number } = {},
  now = new Date(),
): Promise<string> {
  const before = await getPost(db, ctx, input.id)
  if (!before) return 'not_found'
  if (input.version !== undefined && input.version !== postVersion(before)) return 'changed'
  const { timezone } = await businessOf(db, ctx)
  const same =
    input.date === todayIn(timezone, before.scheduledAt) && input.time === timeIn(timezone, before.scheduledAt) &&
    input.text.trim() === before.message.trim() && (input.photoId || null) === before.photoId
  if (same) return approvePost(db, ctx, input.id, { acknowledged: input.acknowledged }, now)
  const saved = await savePlanned(db, { writer: null }, ctx, { ...input, useAi: false }, options, now)
  if (!saved.ok) return `plan_${saved.reason}`
  // The tick was for the warnings that were on screen, not for ones the changes raise.
  const seen = new Set(before.warnings.map((w) => w.text))
  const acknowledged = input.acknowledged && saved.post.warnings.every((w) => seen.has(w.text))
  return approvePost(db, ctx, input.id, { acknowledged }, now)
}

/** A box dragged to another hour. The post keeps its words, picture and minutes. */
export async function movePlanned(
  db: Db,
  ctx: TenantContext,
  input: { id: string; date: string; hour: number; days: number },
  options: { limit?: number } = {},
  now = new Date(),
): Promise<PlanResult> {
  const post = await getPost(db, ctx, input.id)
  // An approved post is not dragged: moving it would quietly remove the approval.
  if (!post || !['DRAFT', 'PENDING_APPROVAL', 'HELD'].includes(post.status) || post.writingAt) return { ok: false, reason: 'not_found' }
  const { timezone } = await businessOf(db, ctx)
  const hour = String(input.hour).padStart(2, '0')
  let time = `${hour}:${timeIn(timezone, post.scheduledAt).slice(3)}`
  const running = input.date === todayIn(timezone, now) && timeIn(timezone, now).startsWith(hour)
  if (running && zonedToUtc(input.date, time, timezone) <= now) {
    time = `${hour}:${String(Math.min(59, Number(timeIn(timezone, now).slice(3)) + 5)).padStart(2, '0')}`
  }
  const same = { id: post.id, date: input.date, time, days: input.days, text: post.message || ' ', useAi: false, photoId: post.photoId }
  return savePlanned(db, { writer: null }, ctx, same, { ...options, keepError: true }, now)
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
): Promise<{ sent: number; approved: number; unready: number }> {
  const result = { sent: 0, approved: 0, unready: 0 }
  const business = await businessOf(db, ctx)
  if (business.stoppedAt || !PLAN_DAYS.includes(input.days)) return result
  const ticked = new Set(planWindow(business.timezone, input.days, now).filter((d) => !input.offDates.includes(d)))
  const drafts = (await takenPosts(db, ctx, now)).filter(
    (p) => p.status === 'DRAFT' && p.scheduledAt > now && ticked.has(todayIn(business.timezone, p.scheduledAt)),
  )
  for (const post of drafts) {
    const warnings = await sendDraft(db, ctx, post.id, now)
    if (!warnings) {
      result.unready++
      continue
    }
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
