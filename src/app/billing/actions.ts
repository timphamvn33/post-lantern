'use server'

import { eq } from 'drizzle-orm'
import { redirect } from 'next/navigation'
import { billing, checkoutUrl, planAllows, PLANS, portalUrl, type PlanId } from '@/billing/billing'
import { getDb } from '@/db/client'
import { users } from '@/db/schema'
import { getEnv } from '@/env'
import { requireBusiness } from '@/web/current-user'

export async function subscribe(form: FormData) {
  const ctx = await requireBusiness()
  const stripe = billing()
  const plan = String(form.get('plan') ?? '')
  // Someone with a plan changes it in Stripe's portal; a second checkout would charge twice.
  if (!stripe || !Object.hasOwn(PLANS, plan) || (await planAllows(getDb(), ctx))) redirect('/billing')
  const [user] = await getDb().select({ email: users.email }).from(users).where(eq(users.id, ctx.userId))
  redirect(await checkoutUrl(getDb(), stripe.api, stripe.config, ctx, plan as PlanId, user.email, getEnv().APP_URL))
}

export async function manage() {
  const ctx = await requireBusiness()
  const stripe = billing()
  if (!stripe) redirect('/billing')
  redirect((await portalUrl(getDb(), stripe.api, ctx, getEnv().APP_URL)) ?? '/billing')
}
