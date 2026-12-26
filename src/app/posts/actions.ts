'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { hasConsent } from '@/business/consent'
import { getIllustrator, getWriter } from '@/ai'
import { billing, planAllows, postsPerWeek } from '@/billing/billing'
import { getDb } from '@/db/client'
import { getEnv } from '@/env'
import type { TenantContext } from '@/db/tenant'
import { deletePhoto } from '@/photos/photos'
import { localStorage } from '@/photos/storage'
import { getProfile, updateSchedule } from '@/business/profile'
import { rewritePost } from '@/posts/draft'
import { draftHolidays, newPicture, setHolidays } from '@/posts/holidays'
import { approveAll, approvePost, cancelPost, editPost, getPost, movedTo, startPosting, stopPosting } from '@/posts/posts'
import { editPublished, publishNow, removePublished, type ChangeResult, type PublishDeps } from '@/posts/publish'
import { approvePlanned, movePlanned, sendPlan, setAutoApprove } from '@/posts/plan'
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
const done = (status: string, open?: string, code?: number): never =>
  redirect(`/posts?status=${status}${open ? `&open=${encodeURIComponent(open)}` : ''}${code === undefined ? '' : `&code=${code}`}`)

export async function removePhoto(form: FormData) {
  const ctx = await requireBusiness()
  await deletePhoto(getDb(), storage(), ctx, field(form, 'id'))
  revalidatePath('/posts')
}

/** Tone and time zone. The other schedule fields are kept as they are. */
export async function saveSettings(form: FormData) {
  const ctx = await requireBusiness()
  const profile = (await getProfile(getDb(), ctx))!
  const result = await updateSchedule(getDb(), ctx, {
    tone: field(form, 'tone'),
    timezone: field(form, 'timezone'),
    postingDays: profile.postingDays,
    postingTime: profile.postingTime,
  })
  done(result.ok ? 'settings_saved' : 'settings_invalid')
}

// The table's actions answer with a status word instead of redirecting, so the page stays where it is.
export async function sendThePlan(form: FormData): Promise<string> {
  const ctx = await requireBusiness()
  if (await planMissing(ctx)) return 'no_plan'
  const result = await sendPlan(getDb(), ctx, { days: Number(field(form, 'days')), offDates: form.getAll('off').map(String) })
  revalidatePath('/posts')
  if (!result.sent) return result.unready ? 'not_ready' : 'nothing_to_send'
  return result.approved ? 'sent_approved' : 'sent'
}

export async function approveBox(form: FormData): Promise<string> {
  const ctx = await requireBusiness()
  const db = getDb()
  const result = await approvePlanned(db, ctx, {
    id: field(form, 'id'),
    date: field(form, 'date'),
    time: field(form, 'time'),
    days: Number(field(form, 'days')),
    text: message(form),
    photoId: field(form, 'photoId') || null,
    version: field(form, 'version'),
    acknowledged: form.get('acknowledged') === 'on',
  }, { limit: await postsPerWeek(db, ctx) })
  revalidatePath('/posts')
  return result
}

export async function removePlanned(id: string): Promise<string> {
  const ctx = await requireBusiness()
  const ok = await cancelPost(getDb(), ctx, String(id))
  revalidatePath('/posts')
  return ok ? 'cancelled' : 'not_found'
}

export async function moveBox(id: string, date: string, hour: number, days: number): Promise<string> {
  const ctx = await requireBusiness()
  // Arguments come from the browser, so they are checked like a form's.
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) return 'plan_time'
  const result = await movePlanned(getDb(), ctx, { id: String(id), date: String(date), hour, days }, { limit: await postsPerWeek(getDb(), ctx) })
  revalidatePath('/posts')
  if (!result.ok) return `plan_${result.reason}`
  return result.post.status === 'DRAFT' ? 'moved' : 'saved'
}

export async function saveAutoApprove(form: FormData) {
  const ctx = await requireBusiness()
  const on = form.get('auto') === 'on'
  await setAutoApprove(getDb(), ctx, on)
  done(on ? 'auto_on' : 'auto_off')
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

/** Changes something already on the Page, noting Facebook's reason when it says no. */
async function onPage(form: FormData, ok: string, change: (deps: PublishDeps, ctx: TenantContext, id: string) => Promise<ChangeResult>) {
  const ctx = await requireBusiness()
  const id = field(form, 'id')
  const deps = publishDeps()
  if (!deps) done('no_connection', id)
  let code: number | undefined
  const result = await change({ ...deps!, refused: (c) => (code = c) }, ctx, id)
  done(result === 'done' ? ok : result === 'failed' ? 'change_refused' : result, id, code)
}

export async function changeOnPage(form: FormData) {
  await onPage(form, 'updated_on_page', (deps, ctx, id) => editPublished(getDb(), deps, ctx, id, message(form)))
}

export async function deleteOnPage(form: FormData) {
  await onPage(form, 'deleted_on_page', (deps, ctx, id) => removePublished(getDb(), deps, ctx, id))
}

export async function stopAll() {
  await stopPosting(getDb(), await requireBusiness())
  done('stopped')
}

export async function startAgain() {
  await startPosting(getDb(), await requireBusiness())
  done('started')
}
