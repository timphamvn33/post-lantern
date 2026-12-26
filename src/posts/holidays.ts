import { and, eq } from 'drizzle-orm'
import { PictureError, type Illustrator } from '@/ai/picture'
import { WriterError, type Writer } from '@/ai/writer'
import { allow } from '@/auth/rate-limit'
import { hasConsent } from '@/business/consent'
import { audit } from '@/db/audit'
import type { Db } from '@/db/client'
import { businesses, photos, posts } from '@/db/schema'
import { withTenant, type TenantContext } from '@/db/tenant'
import { todayIn } from '@/facts/money'
import { addPhoto, deletePhoto } from '@/photos/photos'
import type { PhotoStorage } from '@/photos/storage'
import { aiBlock, compose, material } from './draft'
import { createPost, editPost, getPost, OPEN_STATES } from './posts'
import { addDays, weekdayOf, zonedToUtc } from './time'

/** Holiday posts go out at this time. */
const HOLIDAY_TIME = '10:00'
/** A draft is made this many days before the holiday, to leave time to approve it. */
const AHEAD_DAYS = 7
/** Each picture costs money, so one business gets this many in a day. */
const DAILY_PICTURE_LIMIT = 10

/** The nth given weekday of a month, where 0 is Sunday. */
function nth(year: number, month: number, weekday: number, n: number): string {
  const first = `${year}-${String(month).padStart(2, '0')}-01`
  return addDays(first, ((weekday - weekdayOf(first) + 7) % 7) + 7 * (n - 1))
}

export type Holiday = { id: string; name: string; on: (year: number) => string }

export const HOLIDAYS: Holiday[] = [
  { id: 'new_year', name: "New Year's Day", on: (y) => `${y}-01-01` },
  { id: 'valentines', name: "Valentine's Day", on: (y) => `${y}-02-14` },
  { id: 'mothers_day', name: "Mother's Day", on: (y) => nth(y, 5, 0, 2) },
  { id: 'fathers_day', name: "Father's Day", on: (y) => nth(y, 6, 0, 3) },
  { id: 'july_4', name: 'Independence Day (July 4th)', on: (y) => `${y}-07-04` },
  { id: 'labor_day', name: 'Labor Day', on: (y) => nth(y, 9, 1, 1) },
  { id: 'halloween', name: 'Halloween', on: (y) => `${y}-10-31` },
  { id: 'thanksgiving', name: 'Thanksgiving', on: (y) => nth(y, 11, 4, 4) },
  { id: 'christmas', name: 'Christmas', on: (y) => `${y}-12-25` },
]

/** The next time the holiday falls, today included. */
export function nextDate(holiday: Holiday, today: string): string {
  const year = Number(today.slice(0, 4))
  return holiday.on(year) >= today ? holiday.on(year) : holiday.on(year + 1)
}

/** The next posting moment for a holiday: today's only if 10am is still ahead. */
export function upcoming(holiday: Holiday, business: { timezone: string }, now = new Date()): { date: string; at: Date } {
  let date = nextDate(holiday, todayIn(business.timezone, now))
  if (zonedToUtc(date, HOLIDAY_TIME, business.timezone) <= now) date = nextDate(holiday, addDays(date, 1))
  return { date, at: zonedToUtc(date, HOLIDAY_TIME, business.timezone) }
}

export async function setHolidays(db: Db, ctx: TenantContext, chosen: string[]): Promise<void> {
  const holidays = HOLIDAYS.map((h) => h.id).filter((id) => chosen.includes(id))
  await withTenant(db, ctx, async (tx) => {
    await tx.update(businesses).set({ holidays }).where(eq(businesses.id, ctx.businessId))
    await audit(tx, { ...ctx, action: 'profile.updated' })
  })
}

export type HolidayProblem = 'no_consent' | 'ai_limit' | 'picture' | 'text'

type PictureDeps = { illustrator: Illustrator; storage: PhotoStorage }

/** Returns the stored picture's ID, or why there is none. */
async function makePicture(
  db: Db, deps: PictureDeps, ctx: TenantContext, holiday: Holiday, businessType: string, now: Date,
): Promise<{ id: string } | { problem: 'ai_limit' | 'picture' }> {
  if (!(await allow(db, `picture:${ctx.businessId}`, DAILY_PICTURE_LIMIT, 86_400_000, now))) return { problem: 'ai_limit' }
  try {
    const data = await deps.illustrator.picture({ holiday: holiday.name, businessType })
    const added = await addPhoto(db, deps.storage, ctx, { data, rightsConfirmed: true, generated: true })
    return added.ok ? { id: added.id } : { problem: 'picture' }
  } catch (error) {
    if (!(error instanceof PictureError)) throw error
    return { problem: 'picture' }
  }
}

/** Drafts each chosen holiday that is close and has no post yet. Stops at the first problem. */
export async function draftHolidays(
  db: Db,
  deps: PictureDeps & { writer: Writer },
  ctx: TenantContext,
  now = new Date(),
): Promise<{ created: number; problem: HolidayProblem | null }> {
  let created = 0
  for (const holiday of HOLIDAYS) {
    const source = await material(db, ctx, now)
    const { business } = source
    if (business.stoppedAt) break
    if (!business.holidays.includes(holiday.id)) continue
    const { date, at } = upcoming(holiday, business, now)
    if (date > addDays(todayIn(business.timezone, now), AHEAD_DAYS)) continue
    const slotKey = `holiday:${holiday.id}:${date.slice(0, 4)}`
    const taken = await withTenant(db, ctx, (tx) =>
      tx.select({ id: posts.id }).from(posts).where(and(eq(posts.businessId, ctx.businessId), eq(posts.slotKey, slotKey))),
    )
    if (taken.length) continue
    const block = await aiBlock(db, ctx, now)
    if (block) return { created, problem: block }
    const picture = await makePicture(db, deps, ctx, holiday, business.type, now)
    if ('problem' in picture) return { created, problem: picture.problem }
    // Kept on the post, so that "write it again" still knows what it is for.
    const note = `A warm greeting for ${holiday.name}`
    try {
      const written = await compose(deps.writer, await material(db, ctx, at), { photo: null, at, note, topic: null })
      await createPost(db, ctx, { source: 'holiday', scheduledAt: at, slotKey, photoId: picture.id, note, ...written }, now)
      created++
    } catch (error) {
      await deletePhoto(db, deps.storage, ctx, picture.id)
      if (!(error instanceof WriterError)) throw error
      return { created, problem: 'text' }
    }
  }
  return { created, problem: null }
}

/** Swaps the picture of a holiday post that has not gone out. Like any change, it needs approval again. */
export async function newPicture(db: Db, deps: PictureDeps, ctx: TenantContext, id: string, now = new Date()): Promise<boolean> {
  const post = await getPost(db, ctx, id)
  const holiday = HOLIDAYS.find((h) => post?.slotKey?.startsWith(`holiday:${h.id}:`))
  if (!post || !holiday || !OPEN_STATES.includes(post.status) || !(await hasConsent(db, ctx, 'ai_processing'))) return false
  const { business } = await material(db, ctx, now)
  const picture = await makePicture(db, deps, ctx, holiday, business.type, now)
  if ('problem' in picture) return false
  if (!(await editPost(db, ctx, id, { message: post.message, photoId: picture.id }, now))) return false
  // The old picture was made for this post, so nothing else needs it.
  const [old] = await withTenant(db, ctx, (tx) =>
    tx.select({ generated: photos.generated }).from(photos).where(and(eq(photos.businessId, ctx.businessId), eq(photos.id, post.photoId ?? id))),
  )
  if (old?.generated && post.photoId !== picture.id) await deletePhoto(db, deps.storage, ctx, post.photoId!)
  return true
}
