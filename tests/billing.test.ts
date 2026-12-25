import { beforeEach, describe, expect, test } from 'vitest'
import Stripe from 'stripe'
import {
  cancelSubscription, checkoutUrl, getSubscription, handleStripeEvent, planAllows, readEvent, type BillingConfig, type StripeApi,
} from '@/billing/billing'
import type { Db } from '@/db/client'
import { subscriptions } from '@/db/schema'
import type { TenantContext } from '@/db/tenant'
import { createTestDb } from '../test/helpers/db'
import { makeBusiness } from '../test/helpers/seed'

const config: BillingConfig = { webhookSecret: 'whsec_test', prices: { starter: 'price_s', pro: 'price_p' } }
let db: Db
let a: TenantContext
let b: TenantContext
let current: { status: string; price: string }
let calls: { name: string; args: unknown }[]
let api: StripeApi

beforeEach(async () => {
  db = await createTestDb()
  a = await makeBusiness(db, 'a@example.com')
  b = await makeBusiness(db, 'b@example.com')
  current = { status: 'active', price: 'price_p' }
  calls = []
  api = {
    customers: { create: async () => ({ id: 'cus_1' }) },
    checkout: { sessions: {
      create: async (args: unknown) => (calls.push({ name: 'checkout', args }), { url: 'https://checkout.stripe.test/x' }),
      list: async () => ({ data: [] }),
    } },
    billingPortal: { sessions: { create: async () => ({ url: 'https://portal.stripe.test/x' }) } },
    subscriptions: {
      retrieve: async (id: string) => ({
        id, customer: 'cus_1', status: current.status, metadata: { businessId: a.businessId },
        items: { data: [{ price: { id: current.price }, current_period_end: 1_800_000_000 }] },
      }),
      cancel: async (id: string) => (calls.push({ name: 'cancel', args: id }), {}),
      list: async () => ({ data: [{ id: 'sub_1', status: current.status }] }),
    },
  } as unknown as StripeApi
})

const completed = () =>
  handleStripeEvent(db, api, config, {
    type: 'checkout.session.completed',
    data: { object: { client_reference_id: a.businessId, customer: 'cus_1', subscription: 'sub_1' } },
  } as unknown as Stripe.Event)
const changed = (type = 'customer.subscription.updated') =>
  handleStripeEvent(db, api, config, { type, data: { object: { id: 'sub_1' } } } as unknown as Stripe.Event)

describe('billing', () => {
  test('checkout carries the business so the payment can be matched', async () => {
    expect(await checkoutUrl(db, api, config, a, 'starter', 'a@example.com', 'http://localhost:3000')).toContain('checkout')
    expect(calls[0].args).toMatchObject({
      mode: 'subscription', client_reference_id: a.businessId, customer: 'cus_1',
      line_items: [{ price: 'price_s', quantity: 1 }], subscription_data: { metadata: { businessId: a.businessId } },
    })
  })

  test('a payment turns the plan on for that business only', async () => {
    expect(await planAllows(db, a)).toBe(false)
    await completed()
    expect(await planAllows(db, a)).toBe(true)
    expect(await planAllows(db, b)).toBe(false)
    expect((await getSubscription(db, a))?.plan).toBe('pro')
    expect(await getSubscription(db, b)).toBeNull()

  })

  test('uses what Stripe says now, so late or repeated events cannot revive a plan', async () => {
    await completed()
    current.status = 'canceled'
    await changed('customer.subscription.deleted')
    await completed()
    expect(await planAllows(db, a)).toBe(false)
  })

  test('cancels before an account is deleted, and reports a failure', async () => {
    await completed()
    expect(await cancelSubscription(db, api, a.businessId)).toBe(true)
    expect(calls.at(-1)).toEqual({ name: 'cancel', args: 'sub_1' })
    api.subscriptions.cancel = (async () => { throw new Error('down') }) as never
    expect(await cancelSubscription(db, api, a.businessId)).toBe(false)
    expect(await cancelSubscription(db, api, b.businessId)).toBe(true)
  })

  test('accepts only events signed by Stripe', () => {
    const payload = JSON.stringify({ id: 'evt_1', type: 'customer.subscription.updated', data: { object: {} } })
    const stripe = new Stripe('sk_test_unused')
    const good = stripe.webhooks.generateTestHeaderString({ payload, secret: 'whsec_test' })
    const bad = stripe.webhooks.generateTestHeaderString({ payload, secret: 'whsec_other' })
    expect(readEvent(config, payload, good)?.type).toBe('customer.subscription.updated')
    expect(readEvent(config, payload, bad)).toBeNull()
    expect(readEvent(config, payload, null)).toBeNull()
  })

  test('a business cannot mark itself paid', async () => {
    await completed()
    const rows = await db.select().from(subscriptions)
    expect(rows).toHaveLength(1)
  })
})
