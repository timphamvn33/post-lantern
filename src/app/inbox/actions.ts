'use server'

import { eq } from 'drizzle-orm'
import { redirect } from 'next/navigation'
import { getWriter } from '@/ai'
import { allow } from '@/auth/rate-limit'
import { audit } from '@/db/audit'
import { getDb } from '@/db/client'
import { businesses } from '@/db/schema'
import { withTenant } from '@/db/tenant'
import { getEnv } from '@/env'
import { dismissItem, processInbox, redraft, sendReply, syncInbox } from '@/inbox/inbox'
import { requireBusiness } from '@/web/current-user'
import { publishDeps } from '@/web/deps'

const done = (status: string): never => redirect(`/inbox?status=${status}`)

/** Facebook and the AI, or null when the inbox is off or Facebook is not set up. */
function inboxDeps() {
  const deps = publishDeps()
  return getEnv().META_INBOX && deps ? { meta: deps.meta, key: deps.key, writer: getWriter() } : null
}

export async function reply(form: FormData) {
  const ctx = await requireBusiness()
  const deps = inboxDeps()
  if (!deps) done('no_connection')
  const text = String(form.get('text') ?? '').replaceAll('\r\n', '\n')
  done(await sendReply(getDb(), deps!, ctx, String(form.get('id') ?? ''), text))
}

/** Reads the Page now instead of waiting for the worker's next look. */
export async function checkNow() {
  const ctx = await requireBusiness()
  const deps = inboxDeps()
  if (!deps) done('no_connection')
  if (!(await allow(getDb(), `check:${ctx.businessId}`, 6, 60_000, new Date()))) done('slow_down')
  const result = await syncInbox(getDb(), deps!, ctx)
  if (result !== 'ok') done(result)
  await processInbox(getDb(), deps!, ctx)
  done('checked')
}

export async function writeAgain(form: FormData) {
  const ctx = await requireBusiness()
  const deps = inboxDeps()
  if (!deps) done('no_connection')
  done((await redraft(getDb(), deps!, ctx, String(form.get('id') ?? ''))) ? 'redrafted' : 'not_found')
}

export async function dismiss(form: FormData) {
  await dismissItem(getDb(), await requireBusiness(), String(form.get('id') ?? ''))
  done('dismissed')
}

export async function setAutoReply(form: FormData) {
  const ctx = await requireBusiness()
  const on = form.get('on') === 'yes'
  await withTenant(getDb(), ctx, async (tx) => {
    await tx.update(businesses).set({ autoReply: on }).where(eq(businesses.id, ctx.businessId))
    await audit(tx, { ...ctx, action: on ? 'auto_reply.on' : 'auto_reply.off' })
  })
  done('saved')
}
