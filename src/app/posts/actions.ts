'use server'

import { redirect } from 'next/navigation'
import { getWriter } from '@/ai'
import { billing, getSubscription, planAllows, PLANS, type PlanId } from '@/billing/billing'
import { getDb } from '@/db/client'
import { getEnv } from '@/env'
import { todayIn } from '@/facts/money'
import { localStorage } from '@/photos/storage'
import { getProfile } from '@/business/profile'
import { draftSlots, rewritePost, writeNow } from '@/posts/draft'
import { approveAll, approvePost, cancelPost, editPost, startPosting, stopPosting } from '@/posts/posts'
import { editPublished, publishNow, removePublished } from '@/posts/publish'
import { mondayOf, slotsBetween } from '@/posts/time'
import { requireBusiness } from '@/web/current-user'
import { publishDeps } from '@/web/deps'

const storage = () => localStorage(getEnv().DATA_DIR)
const field = (form: FormData, name: string) => String(form.get(name) ?? '')
const message = (form: FormData) => field(form, 'message').replaceAll('\r\n', '\n').trim().slice(0, 5000)
const done = (status: string): never => redirect(`/posts?status=${status}`)

export async function createNow(form: FormData) {
  const ctx = await requireBusiness()
  const result = await writeNow(
    getDb(),
    { writer: getWriter(), storage: storage() },
    ctx,
    { text: message(form), useAi: form.get('useAi') === 'on', photoId: field(form, 'photoId') || null },
  )
  done(result.ok ? 'created' : result.reason)
}

export async function draftWeekNow() {
  const ctx = await requireBusiness()
  const writer = getWriter()
  if (!writer) done('no_ai')
  const db = getDb()
  const stripe = billing()
  if (stripe && !(await planAllows(db, ctx))) done('no_plan')
  const profile = (await getProfile(db, ctx))!
  const today = todayIn(profile.timezone, new Date())
  const slots = slotsBetween(profile, today, 8).filter((s) => s.at > new Date()).slice(0, stripe ? PLANS[((await getSubscription(db, ctx))?.plan ?? 'starter') as PlanId].postsPerWeek : 7)
  const result = await draftSlots(db, { writer: writer!, storage: storage() }, ctx, { weekStart: mondayOf(today), slots })
  done(result.created ? 'drafted' : result.failed ? 'ai_failed' : 'nothing_to_draft')
}

export async function approve(form: FormData) {
  const ctx = await requireBusiness()
  done(await approvePost(getDb(), ctx, field(form, 'id'), { acknowledged: form.get('acknowledged') === 'on' }))
}

export async function approveClean() {
  const ctx = await requireBusiness()
  await approveAll(getDb(), ctx)
  done('approved')
}

export async function save(form: FormData) {
  const ctx = await requireBusiness()
  const ok = await editPost(getDb(), ctx, field(form, 'id'), { message: message(form) })
  done(ok ? 'saved' : 'not_found')
}

export async function rewrite(form: FormData) {
  const ctx = await requireBusiness()
  const writer = getWriter()
  if (!writer) done('no_ai')
  const ok = await rewritePost(getDb(), { writer: writer!, storage: storage() }, ctx, field(form, 'id'))
  done(ok ? 'saved' : 'ai_failed')
}

export async function cancel(form: FormData) {
  const ctx = await requireBusiness()
  await cancelPost(getDb(), ctx, field(form, 'id'))
  done('cancelled')
}

export async function sendNow(form: FormData) {
  const ctx = await requireBusiness()
  if (billing() && !(await planAllows(getDb(), ctx))) done('no_plan')
  const deps = publishDeps()
  if (!deps) done('no_connection')
  done(await publishNow(getDb(), deps!, ctx, field(form, 'id')))
}

export async function changeOnPage(form: FormData) {
  const ctx = await requireBusiness()
  const deps = publishDeps()
  if (!deps) done('no_connection')
  const result = await editPublished(getDb(), deps!, ctx, field(form, 'id'), message(form))
  done(result === 'done' ? 'updated_on_page' : result)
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
