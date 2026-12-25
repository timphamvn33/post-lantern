'use server'

import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { deleteAccount, setAiConsent, signOutEverywhere } from '@/account/account'
import { billing, cancelSubscription } from '@/billing/billing'
import { getDb } from '@/db/client'
import { getEnv, tokenKey } from '@/env'
import { getMeta } from '@/meta'
import { localStorage } from '@/photos/storage'
import { clearSessionCookie, requireBusiness } from '@/web/current-user'

export async function changeConsent(form: FormData) {
  await setAiConsent(getDb(), await requireBusiness(), form.get('agree') === 'yes')
  redirect('/account?status=saved')
}

export async function signOutAll() {
  const { userId } = await requireBusiness()
  await signOutEverywhere(getDb(), userId)
  await clearSessionCookie()
  redirect('/signin')
}

export async function removeAccount(form: FormData) {
  const ctx = await requireBusiness()
  if (String(form.get('confirm') ?? '').trim() !== 'DELETE') redirect('/account?status=confirm')
  const env = getEnv()
  const meta = getMeta(env)
  const stripe = billing(env)
  const result = await deleteAccount(
    getDb(),
    {
      meta,
      key: meta ? tokenKey(env) : Buffer.alloc(32),
      storage: localStorage(env.DATA_DIR),
      cancelSubscription: stripe ? (id) => cancelSubscription(getDb(), stripe.api, id) : undefined,
    },
    ctx,
  )
  if (result === 'billing') redirect('/account?status=billing')
  ;(await cookies()).delete('oauth_state')
  await clearSessionCookie()
  redirect('/signin?status=deleted')
}
