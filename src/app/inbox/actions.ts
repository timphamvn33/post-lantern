'use server'

import { eq } from 'drizzle-orm'
import { redirect } from 'next/navigation'
import { getWriter } from '@/ai'
import { audit } from '@/db/audit'
import { getDb } from '@/db/client'
import { businesses } from '@/db/schema'
import { withTenant } from '@/db/tenant'
import { getEnv } from '@/env'
import { dismissItem, sendReply } from '@/inbox/inbox'
import { requireBusiness } from '@/web/current-user'
import { publishDeps } from '@/web/deps'

const done = (status: string): never => redirect(`/inbox?status=${status}`)

export async function reply(form: FormData) {
  const ctx = await requireBusiness()
  const deps = publishDeps()
  if (!getEnv().META_INBOX || !deps) done('no_connection')
  const text = String(form.get('text') ?? '').replaceAll('\r\n', '\n')
  done(await sendReply(getDb(), { ...deps!, writer: getWriter() }, ctx, String(form.get('id') ?? ''), text))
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
