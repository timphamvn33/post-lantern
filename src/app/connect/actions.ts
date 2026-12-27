'use server'

import { redirect } from 'next/navigation'
import { getDb } from '@/db/client'
import { getEnv, tokenKey } from '@/env'
import { getMeta } from '@/meta'
import { MetaError } from '@/meta/client'
import { choosePage, disconnect } from '@/meta/connect'
import { requireBusiness } from '@/web/current-user'

export async function selectPage(form: FormData) {
  const ctx = await requireBusiness()
  const env = getEnv()
  const meta = getMeta(env)
  if (!meta) redirect('/connect?status=unavailable')
  let status: string
  try {
    status = await choosePage(getDb(), meta, tokenKey(env), ctx, String(form.get('pageId') ?? ''), { inbox: env.META_INBOX })
  } catch (error) {
    if (!(error instanceof MetaError)) throw error
    status = 'failed'
  }
  redirect(`/connect?status=${status}`)
}

export async function disconnectPage() {
  const ctx = await requireBusiness()
  const env = getEnv()
  const meta = getMeta(env)
  await disconnect(getDb(), meta, meta ? tokenKey(env) : Buffer.alloc(32), ctx)
  redirect('/connect?status=disconnected')
}
