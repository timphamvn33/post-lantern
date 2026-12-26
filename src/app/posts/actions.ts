'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { hasConsent } from '@/business/consent'
import { getIllustrator, getWriter } from '@/ai'
import { billing, getSubscription, planAllows, PLANS, type PlanId } from '@/billing/billing'
import { getDb } from '@/db/client'
import { getEnv } from '@/env'
import { todayIn } from '@/facts/money'
import type { TenantContext } from '@/db/tenant'
import { deletePhoto } from '@/photos/photos'
import { localStorage } from '@/photos/storage'
import { getProfile, updateSchedule } from '@/business/profile'
import { draftSlots, rewritePost, writeNow } from '@/posts/draft'
import { draftHolidays, newPicture, setHolidays } from '@/posts/holidays'
import { approveAll, approvePost, cancelPost, editPost, getPost, movedTo, startPosting, stopPosting } from '@/posts/posts'
import { editPublished, publishNow, removePublished } from '@/posts/publish'
import { slotsBetween } from '@/posts/time'
import { requireBusiness } from '@/web/current-user'
import { publishDeps } from '@/web/deps'

const storage = () => localStorage(getEnv().DATA_DIR)
const field = (form: FormData, name: string) => String(form.get(name) ?? '')
const message = (form: FormData) => field(form, 'message').replaceAll('\r\n', '\n').trim().slice(0, 5000)
/** What the owner saw and ticked. */
const decision = (form: FormData) => ({
  acknowledged: form.get('acknowledged') === 'on',
  version: field(form, 'version'),
  message: form.has('message') ? message(form) : undefined,
  date: field(form, 'date') || undefined,
})
const planMissing = async (ctx: TenantContext) => billing() !== null && !(await planAllows(getDb(), ctx))
/** `open` names the post acted on, so that its card stays unfolded to show what happened. */
const done = (status: string, open?: string): never =>
  redirect(`/posts?status=${status}${open ? `&open=${encodeURIComponent(open)}` : ''}`)

export async function removePhoto(form: FormData) {
  const ctx = await requireBusiness()
  await deletePhoto(getDb(), storage(), ctx, field(form, 'id'))
  revalidatePath('/posts')
}

export async function saveSchedule(form: FormData) {
  const ctx = await requireBusiness()
  const result = await updateSchedule(getDb(), ctx, {
    tone: field(form, 'tone'),
    timezone: field(form, 'timezone'),
    postingDays: form.getAll('postingDays').map(Number),
    postingTime: field(form, 'postingTime'),
  })
  done(result.ok ? 'schedule_saved' : result.errors.postingDays ? 'schedule_days' : 'schedule_invalid')
}

/** Saves the ticks and, when one of those holidays is near, drafts its post straight away. */
export async function saveHolidays(form: FormData) {
  const ctx = await requireBusiness()
  const db = getDb()
  await setHolidays(db, ctx, form.getAll('holiday').map(String))
  const writer = getWriter()
  const illustrator = getIllustrator()
  if (!writer || !illustrator || (await planMissing(ctx))) done('holidays_saved')
  const made = await draftHolidays(db, { writer: writer!, illustrator: illustrator!, storage: storage() }, ctx)
  done(made.problem ? `holiday_${made.problem}` : made.created ? 'holiday_drafted' : 'holidays_saved')
}

export async function anotherPicture(form: FormData) {
  const ctx = await requireBusiness()
  const id = field(form, 'id')
  const illustrator = getIllustrator()
  if (!illustrator) done('no_ai', id)
  if (!(await hasConsent(getDb(), ctx, 'ai_processing'))) done('no_consent', id)
  if (await planMissing(ctx)) done('no_plan', id)
  const ok = await newPicture(getDb(), { illustrator: illustrator!, storage: storage() }, ctx, id)
  done(ok ? 'saved' : 'holiday_picture', id)
}

export async function createNow(form: FormData) {
  const ctx = await requireBusiness()
  if (form.get('useAi') === 'on' && (await planMissing(ctx))) done('no_plan')
  const result = await writeNow(
    getDb(),
    { writer: getWriter(), storage: storage() },
    ctx,
    { text: message(form), useAi: form.get('useAi') === 'on', photoId: field(form, 'photoId') || null, date: field(form, 'date') },
  )
  done(result.ok ? 'created' : result.reason)
}

export async function draftWeekNow() {
  const ctx = await requireBusiness()
  const writer = getWriter()
  if (!writer) done('no_ai')
  const db = getDb()
  if (!(await hasConsent(db, ctx, 'ai_processing'))) done('no_consent')
  const stripe = billing()
  if (stripe && !(await planAllows(db, ctx))) done('no_plan')
  const profile = (await getProfile(db, ctx))!
  const today = todayIn(profile.timezone, new Date())
  const slots = slotsBetween(profile, today, 8).filter((s) => s.at > new Date())
  const limit = stripe ? PLANS[((await getSubscription(db, ctx))?.plan ?? 'starter') as PlanId].postsPerWeek : 7
  const result = await draftSlots(db, { writer: writer!, storage: storage() }, ctx, { slots, limit })
  done(result.created ? 'drafted' : result.failed ? 'ai_failed' : 'nothing_to_draft')
}

export async function approve(form: FormData) {
  const ctx = await requireBusiness()
  done(await approvePost(getDb(), ctx, field(form, 'id'), decision(form)), field(form, 'id'))
}

export async function approveClean(form: FormData) {
  const ctx = await requireBusiness()
  await approveAll(getDb(), ctx, new Date(), form.getAll('post').map(String))
  done('approved')
}

export async function save(form: FormData) {
  const ctx = await requireBusiness()
  const id = field(form, 'id')
  const post = await getPost(getDb(), ctx, id)
  if (!post) done('not_found')
  const moved = field(form, 'date') ? await movedTo(getDb(), ctx, post!, field(form, 'date')) : undefined
  if (moved === null) done('bad_date', id)
  const ok = await editPost(getDb(), ctx, id, { message: message(form), scheduledAt: moved ?? undefined })
  done(ok ? 'saved' : 'not_found', id)
}

export async function rewrite(form: FormData) {
  const ctx = await requireBusiness()
  const writer = getWriter()
  if (!writer) done('no_ai', field(form, 'id'))
  if (!(await hasConsent(getDb(), ctx, 'ai_processing'))) done('no_consent', field(form, 'id'))
  if (await planMissing(ctx)) done('no_plan', field(form, 'id'))
  const ok = await rewritePost(getDb(), { writer: writer!, storage: storage() }, ctx, field(form, 'id'))
  done(ok ? 'saved' : 'ai_failed', field(form, 'id'))
}

export async function cancel(form: FormData) {
  const ctx = await requireBusiness()
  await cancelPost(getDb(), ctx, field(form, 'id'))
  done('cancelled')
}

export async function sendNow(form: FormData) {
  const ctx = await requireBusiness()
  if (billing() && !(await planAllows(getDb(), ctx))) done('no_plan', field(form, 'id'))
  const deps = publishDeps()
  if (!deps) done('no_connection', field(form, 'id'))
  done(await publishNow(getDb(), deps!, ctx, field(form, 'id'), decision(form)), field(form, 'id'))
}

export async function changeOnPage(form: FormData) {
  const ctx = await requireBusiness()
  const deps = publishDeps()
  if (!deps) done('no_connection', field(form, 'id'))
  const result = await editPublished(getDb(), deps!, ctx, field(form, 'id'), message(form))
  done(result === 'done' ? 'updated_on_page' : result, field(form, 'id'))
}

export async function deleteOnPage(form: FormData) {
  const ctx = await requireBusiness()
  const deps = publishDeps()
  if (!deps) done('no_connection')
  const result = await removePublished(getDb(), deps!, ctx, field(form, 'id'))
  done(result === 'done' ? 'deleted_on_page' : result)
}

export async function stopAll() {
  await stopPosting(getDb(), await requireBusiness())
  done('stopped')
}

export async function startAgain() {
  await startPosting(getDb(), await requireBusiness())
  done('started')
}
