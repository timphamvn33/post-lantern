import { and, asc, count, desc, eq, gt, inArray, notInArray } from 'drizzle-orm'
import { WriterError, type Writer, type WriterBusiness, type WriterFact } from '@/ai/writer'
import { allow } from '@/auth/rate-limit'
import { hasConsent } from '@/business/consent'
import type { Db } from '@/db/client'
import { businesses, facts, photos, posts, type Warning } from '@/db/schema'
import { withTenant, type TenantContext } from '@/db/tenant'
import { dollars, isActive, todayIn } from '@/facts/money'
import type { PhotoStorage } from '@/photos/storage'
import { createPost, editPost, getPost, OPEN_STATES, type Post } from './posts'
import { addDays, momentOn, mondayOf, type Slot } from './time'

export { slotsBetween, zonedToUtc } from './time'

export type DraftDeps = { writer: Writer; storage: PhotoStorage }

const PHOTO_REST_DAYS = 60
/** Caps the AI cost one business can cause in a day. */
const DAILY_AI_LIMIT = 40

export async function material(db: Db, ctx: TenantContext, at: Date) {
  return withTenant(db, ctx, async (tx) => {
    const [business] = await tx.select().from(businesses).where(eq(businesses.id, ctx.businessId))
    const rows = await tx.select().from(facts).where(eq(facts.businessId, ctx.businessId)).orderBy(asc(facts.createdAt))
    const recent = await tx
      .select({ message: posts.message })
      .from(posts)
      .where(eq(posts.businessId, ctx.businessId))
      .orderBy(desc(posts.createdAt))
      .limit(8)
    const [{ n }] = await tx.select({ n: count() }).from(posts).where(eq(posts.businessId, ctx.businessId))
    const current: WriterFact[] = rows
      .filter((f) => isActive(f, business.timezone, at))
      .map((f) => ({
        kind: f.kind,
        label: f.label,
        detail: f.detail,
        price: dollars(f.amountCents),
        dollarsOff: dollars(f.amountOffCents),
        percentOff: f.percentOff ?? undefined,
        startsOn: f.startsOn ?? undefined,
        endsOn: f.endsOn ?? undefined,
      }))
    const about: WriterBusiness = {
      name: business.name, type: business.type, description: business.description,
      services: business.services, hours: business.hours, tone: business.tone,
    }
    return { business, about, facts: current, recent: recent.map((r) => r.message), made: n }
  })
}

/** The photo that has waited longest among those not used within the last 60 days. */
async function nextPhoto(db: Db, storage: PhotoStorage, ctx: TenantContext, at: Date) {
  const rows = await withTenant(db, ctx, async (tx) => {
    const all = await tx.select().from(photos).where(eq(photos.businessId, ctx.businessId)).orderBy(asc(photos.createdAt))
    const uses = await tx
      .select({ photoId: posts.photoId, at: posts.scheduledAt })
      .from(posts)
      .where(and(eq(posts.businessId, ctx.businessId), inArray(posts.status, [...OPEN_STATES, 'PUBLISHING', 'PUBLISHED', 'UNKNOWN'])))
    return all.map((p) => ({
      ...p,
      lastUsed: Math.max(0, ...uses.filter((u) => u.photoId === p.id).map((u) => u.at.getTime())),
    }))
  })
  const rested = rows
    // A holiday picture belongs to its holiday.
    .filter((p) => !p.generated)
    .filter((p) => at.getTime() - p.lastUsed >= PHOTO_REST_DAYS * 86_400_000)
    .sort((a, b) => a.lastUsed - b.lastUsed)
  if (!rested[0]) return { id: null, data: null }
  return { id: rested[0].id, data: rested[0].kind === 'photo' ? await storage.get(rested[0].storageKey) : null }
}

export async function compose(
  writer: Writer,
  source: Awaited<ReturnType<typeof material>>,
  input: { photo: Buffer | null; at: Date; note: string | null; topic: string | null },
): Promise<{ message: string; extraWarnings: Warning[] }> {
  const { about: business, facts: current, recent } = source
  const { message } = await writer.write({
    business, facts: current, recent, topic: input.topic, note: input.note,
    date: todayIn(source.business.timezone, input.at), photo: input.photo,
  })
  const review = await writer.review({ message, facts: current, business, photo: input.photo })
  const extraWarnings: Warning[] = review.claims
    .filter((c) => c.support === 'none' || (c.support === 'fact' && (c.factNumber === null || c.factNumber < 1 || c.factNumber > current.length)))
    .map((c) => ({ level: 'warn', code: 'claim', text: `Check this is true: "${c.quote}"` }))
  if (input.photo && (review.faces || review.children)) {
    const who = review.children ? 'a child' : 'a face'
    extraWarnings.push({ level: 'warn', code: 'photo', text: `The photo seems to show ${who}. Confirm you have permission.` })
  }
  return { message, extraWarnings }
}

/** Why this business cannot use the AI just now. Null means it may, and counts one use. */
export async function aiBlock(db: Db, ctx: TenantContext, now: Date): Promise<'no_consent' | 'ai_limit' | null> {
  if (!(await hasConsent(db, ctx, 'ai_processing'))) return 'no_consent'
  return (await allow(db, `draft:${ctx.businessId}`, DAILY_AI_LIMIT, 86_400_000, now)) ? null : 'ai_limit'
}

export async function draftSlots(
  db: Db,
  deps: DraftDeps,
  ctx: TenantContext,
  week: { slots: Slot[]; limit?: number },
  now = new Date(),
): Promise<{ created: number; failed: number }> {
  const result = { created: 0, failed: 0 }
  for (const slot of week.slots) {
    if (slot.at <= now) continue
    const source = await material(db, ctx, slot.at)
    if (source.business.stoppedAt) break
    const taken = await withTenant(db, ctx, (tx) =>
      tx.select({ id: posts.id }).from(posts).where(and(eq(posts.businessId, ctx.businessId), eq(posts.slotKey, slot.key))),
    )
    if (taken.length) continue
    const weekStart = mondayOf(slot.key)
    const inWeek = await withTenant(db, ctx, (tx) =>
      tx
        .select({ id: posts.id })
        .from(posts)
        .where(and(eq(posts.businessId, ctx.businessId), eq(posts.weekStart, weekStart), notInArray(posts.status, ['CANCELLED']))),
    )
    if (week.limit !== undefined && inWeek.length >= week.limit) continue
    if (await aiBlock(db, ctx, now)) break
    const photo = await nextPhoto(db, deps.storage, ctx, slot.at)
    const topics = source.business.topics
    try {
      const written = await compose(deps.writer, source, {
        photo: photo.data, at: slot.at, note: null,
        topic: topics.length ? topics[source.made % topics.length] : null,
      })
      await createPost(db, ctx, { source: 'weekly', scheduledAt: slot.at, weekStart, slotKey: slot.key, photoId: photo.id, ...written }, now)
      result.created++
    } catch (error) {
      if (!(error instanceof WriterError)) throw error
      result.failed++
      // The service is down: trying the other days now would only use up the daily allowance.
      if (error.reason === 'unavailable') break
    }
  }
  return result
}

/** The first day from today with no post on it. */
export async function nextFreeDate(db: Db, ctx: TenantContext, now = new Date()): Promise<string> {
  return withTenant(db, ctx, async (tx) => {
    const [business] = await tx.select().from(businesses).where(eq(businesses.id, ctx.businessId))
    const rows = await tx
      .select({ at: posts.scheduledAt })
      .from(posts)
      .where(and(
        eq(posts.businessId, ctx.businessId),
        inArray(posts.status, [...OPEN_STATES, 'PUBLISHING', 'PUBLISHED', 'UNKNOWN']),
        // Two days back is enough to include all of today in any time zone.
        gt(posts.scheduledAt, new Date(now.getTime() - 2 * 86_400_000)),
      ))
    const taken = new Set(rows.map((r) => todayIn(business.timezone, r.at)))
    let date = todayIn(business.timezone, now)
    while (taken.has(date)) date = addDays(date, 1)
    return date
  })
}

export type WriteNowResult = { ok: true; post: Post } | { ok: false; reason: 'empty' | 'date' | 'no_ai' | 'no_consent' | 'ai_limit' | 'ai_failed' }

/** A post the owner asks for outside the weekly batch. It still needs approval. */
export async function writeNow(
  db: Db,
  deps: { writer: Writer | null; storage: PhotoStorage },
  ctx: TenantContext,
  input: { text: string; useAi: boolean; photoId?: string | null; at?: Date; date?: string },
  now = new Date(),
): Promise<WriteNowResult> {
  const text = input.text.trim()
  let at = input.at
  if (!at) {
    const [business] = await withTenant(db, ctx, (tx) => tx.select().from(businesses).where(eq(businesses.id, ctx.businessId)))
    const date = input.date || (await nextFreeDate(db, ctx, now))
    const chosen = momentOn(date, business, todayIn(business.timezone, now), now)
    if (!chosen) return { ok: false, reason: 'date' }
    at = chosen
  }
  if (!input.useAi) {
    if (!text) return { ok: false, reason: 'empty' }
    return { ok: true, post: await createPost(db, ctx, { source: 'now', message: text, scheduledAt: at, photoId: input.photoId }, now) }
  }
  if (!deps.writer) return { ok: false, reason: 'no_ai' }
  const block = await aiBlock(db, ctx, now)
  if (block) return { ok: false, reason: block }
  const source = await material(db, ctx, at)
  const photo = input.photoId ? await loadPhoto(db, deps.storage, ctx, input.photoId) : null
  try {
    const written = await compose(deps.writer, source, { photo, at, note: text || null, topic: null })
    return { ok: true, post: await createPost(db, ctx, { source: 'now', scheduledAt: at, photoId: input.photoId, note: text || null, ...written }, now) }
  } catch (error) {
    if (!(error instanceof WriterError)) throw error
    return { ok: false, reason: 'ai_failed' }
  }
}

async function loadPhoto(db: Db, storage: PhotoStorage, ctx: TenantContext, photoId: string): Promise<Buffer | null> {
  const rows = await withTenant(db, ctx, (tx) => tx.select().from(photos).where(eq(photos.businessId, ctx.businessId)))
  const row = rows.find((p) => p.id === photoId)
  // The AI is sent pictures only: a video is for the owner to watch before approving.
  return row?.kind === 'photo' ? storage.get(row.storageKey) : null
}

export async function rewritePost(db: Db, deps: DraftDeps, ctx: TenantContext, id: string, now = new Date()): Promise<boolean> {
  const post = await getPost(db, ctx, id)
  if (!post || !OPEN_STATES.includes(post.status) || (await aiBlock(db, ctx, now))) return false
  const at = post.scheduledAt > now ? post.scheduledAt : now
  const source = await material(db, ctx, at)
  const photo = post.photoId ? await loadPhoto(db, deps.storage, ctx, post.photoId) : null
  try {
    const written = await compose(deps.writer, source, { photo, at, note: post.note, topic: null })
    return await editPost(db, ctx, id, written, now)
  } catch (error) {
    if (!(error instanceof WriterError)) throw error
    return false
  }
}
