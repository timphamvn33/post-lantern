import { safely } from '@/db/errors'
import { eq } from 'drizzle-orm'
import Stripe from 'stripe'
import type { Db } from '@/db/client'
import { businesses, subscriptions } from '@/db/schema'
import { withTenant, type TenantContext } from '@/db/tenant'
import { getEnv, type Env } from '@/env'

// Multi-Location ($99) is not offered: the app has one Page per business so far.
export const PLANS = {
  starter: { name: 'Starter', price: 29, postsPerWeek: 3 },
  pro: { name: 'Pro', price: 49, postsPerWeek: 7 },
} as const
export type PlanId = keyof typeof PLANS

export type BillingConfig = { webhookSecret: string; prices: Record<PlanId, string> }
export type StripeApi = Pick<Stripe, 'checkout' | 'billingPortal' | 'subscriptions' | 'customers'>

export const PAID = ['active', 'trialing', 'past_due']
/** Stripe will never charge again for these. */
const ENDED = ['canceled', 'incomplete_expired']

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

async function checkoutUrlQuery(
  db: Db,
  api: StripeApi,
  config: BillingConfig,
  ctx: TenantContext,
  plan: PlanId,
  email: string,
  appUrl: string,
): Promise<string> {
  // The customer is created and remembered first, so deleting the account can always find it.
  let customer = (await getSubscription(db, ctx))?.customerId
  if (!customer) {
    customer = (await api.customers.create({ email, metadata: { businessId: ctx.businessId } })).id
    await db.insert(subscriptions).values({ businessId: ctx.businessId, customerId: customer }).onConflictDoNothing()
  }
  const session = await api.checkout.sessions.create({
    mode: 'subscription',
    line_items: [{ price: config.prices[plan], quantity: 1 }],
    client_reference_id: ctx.businessId,
    subscription_data: { metadata: { businessId: ctx.businessId } },
    customer,
    success_url: `${appUrl}/billing?status=thanks`,
    cancel_url: `${appUrl}/billing`,
  })
  return session.url!
}
export const checkoutUrl = safely(checkoutUrlQuery)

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
  const stop = async () => {
    if (!ENDED.includes(sub.status)) await api.subscriptions.cancel(sub.id)
  }
  const [business] = await db.select({ id: businesses.id }).from(businesses).where(eq(businesses.id, businessId))
  // Paid for an account that has since been deleted.
  if (!business) return stop()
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
  if (existing?.subscriptionId && existing.subscriptionId !== sub.id) {
    if (!PAID.includes(sub.status)) return
    // Two live subscriptions would charge twice.
    if (PAID.includes(existing.status)) return stop()
  }
  await db.insert(subscriptions).values(row).onConflictDoUpdate({ target: subscriptions.businessId, set: row })
}

async function handleStripeEventQuery(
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
export const handleStripeEvent = safely(handleStripeEventQuery)

/** Ends everything that could still charge this business. False if Stripe could not be reached. */
async function cancelSubscriptionQuery(db: Db, api: StripeApi, businessId: string): Promise<boolean> {
  const [row] = await db.select().from(subscriptions).where(eq(subscriptions.businessId, businessId))
  if (!row) return true
  try {
    const open = await api.checkout.sessions.list({ customer: row.customerId, status: 'open' })
    for (const session of open.data) await api.checkout.sessions.expire(session.id)
    const all = await api.subscriptions.list({ customer: row.customerId, status: 'all', limit: 100 })
    for (const sub of all.data) {
      if (!ENDED.includes(sub.status)) await api.subscriptions.cancel(sub.id)
    }
    return true
  } catch {
    return false
  }
}
export const cancelSubscription = safely(cancelSubscriptionQuery)

/** The most posts the plan takes in a week. Undefined when nothing is charged. */
export async function postsPerWeek(db: Db, ctx: TenantContext): Promise<number | undefined> {
  if (!billing()) return undefined
  return PLANS[((await getSubscription(db, ctx))?.plan ?? 'starter') as PlanId].postsPerWeek
}
