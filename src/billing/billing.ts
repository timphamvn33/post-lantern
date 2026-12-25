import { eq } from 'drizzle-orm'
import Stripe from 'stripe'
import type { Db } from '@/db/client'
import { subscriptions } from '@/db/schema'
import { withTenant, type TenantContext } from '@/db/tenant'
import { getEnv, type Env } from '@/env'

// Multi-Location ($99) is not offered: the app has one Page per business so far.
export const PLANS = {
  starter: { name: 'Starter', price: 29, postsPerWeek: 3 },
  pro: { name: 'Pro', price: 49, postsPerWeek: 7 },
} as const
export type PlanId = keyof typeof PLANS

export type BillingConfig = { webhookSecret: string; prices: Record<PlanId, string> }
export type StripeApi = Pick<Stripe, 'checkout' | 'billingPortal' | 'subscriptions'>

const PAID = ['active', 'trialing', 'past_due']

/** Null when Stripe is not set up: the app then runs without charging. */
export function billing(env: Env = getEnv()): { api: StripeApi; config: BillingConfig } | null {
  const { STRIPE_SECRET_KEY: key, STRIPE_WEBHOOK_SECRET: secret, STRIPE_PRICE_STARTER: starter, STRIPE_PRICE_PRO: pro } = env
  if (!key || !secret || !starter || !pro) return null
  return { api: new Stripe(key), config: { webhookSecret: secret, prices: { starter, pro } } }
}

export async function getSubscription(db: Db, ctx: TenantContext) {
  const [row] = await withTenant(db, ctx, (tx) =>
    tx.select().from(subscriptions).where(eq(subscriptions.businessId, ctx.businessId)),
  )
  return row ?? null
}

export async function planAllows(db: Db, ctx: TenantContext): Promise<boolean> {
  const row = await getSubscription(db, ctx)
  return row !== null && PAID.includes(row.status)
}

export async function checkoutUrl(
  db: Db,
  api: StripeApi,
  config: BillingConfig,
  ctx: TenantContext,
  plan: PlanId,
  email: string,
  appUrl: string,
): Promise<string> {
  const existing = await getSubscription(db, ctx)
  const session = await api.checkout.sessions.create({
    mode: 'subscription',
    line_items: [{ price: config.prices[plan], quantity: 1 }],
    client_reference_id: ctx.businessId,
    subscription_data: { metadata: { businessId: ctx.businessId } },
    ...(existing ? { customer: existing.customerId } : { customer_email: email }),
    success_url: `${appUrl}/billing?status=thanks`,
    cancel_url: `${appUrl}/billing`,
  })
  return session.url!
}

export async function portalUrl(db: Db, api: StripeApi, ctx: TenantContext, appUrl: string): Promise<string | null> {
  const row = await getSubscription(db, ctx)
  if (!row) return null
  return (await api.billingPortal.sessions.create({ customer: row.customerId, return_url: `${appUrl}/billing` })).url
}

export function readEvent(config: BillingConfig, rawBody: string, signature: string | null): Stripe.Event | null {
  if (!signature) return null
  try {
    return Stripe.webhooks.constructEvent(rawBody, signature, config.webhookSecret)
  } catch {
    return null
  }
}

/** Events arrive late and out of order, so the subscription is always read fresh from Stripe. */
async function sync(db: Db, api: StripeApi, config: BillingConfig, subscriptionId: string): Promise<void> {
  const sub = await api.subscriptions.retrieve(subscriptionId)
  const businessId = sub.metadata.businessId
  if (!businessId) return
  const item = sub.items.data[0]
  const plan = (Object.keys(config.prices) as PlanId[]).find((p) => config.prices[p] === item?.price.id) ?? null
  const row = {
    businessId,
    customerId: typeof sub.customer === 'string' ? sub.customer : sub.customer.id,
    subscriptionId: sub.id,
    plan,
    status: sub.status,
    periodEnd: item?.current_period_end ? new Date(item.current_period_end * 1000) : null,
  }
  const [existing] = await db.select().from(subscriptions).where(eq(subscriptions.businessId, businessId))
  // An old, ended subscription must not overwrite a newer one.
  if (existing && existing.subscriptionId !== sub.id && !PAID.includes(sub.status)) return
  await db.insert(subscriptions).values(row).onConflictDoUpdate({ target: subscriptions.businessId, set: row })
}

export async function handleStripeEvent(
  db: Db,
  api: StripeApi,
  config: BillingConfig,
  event: Stripe.Event,
): Promise<void> {
  if (event.type === 'checkout.session.completed') {
    const id = event.data.object.subscription
    if (id) await sync(db, api, config, typeof id === 'string' ? id : id.id)
  } else if (event.type.startsWith('customer.subscription.')) {
    await sync(db, api, config, (event.data.object as Stripe.Subscription).id)
  }
}

export async function cancelSubscription(db: Db, api: StripeApi, businessId: string): Promise<boolean> {
  const [row] = await db.select().from(subscriptions).where(eq(subscriptions.businessId, businessId))
  if (!row?.subscriptionId || row.status === 'canceled') return true
  try {
    await api.subscriptions.cancel(row.subscriptionId)
    return true
  } catch {
    return false
  }
}
