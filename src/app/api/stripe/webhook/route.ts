import { NextResponse, type NextRequest } from 'next/server'
import { billing, handleStripeEvent, readEvent } from '@/billing/billing'
import { getDb } from '@/db/client'

/** Called by Stripe: the signature is the proof. */
export async function POST(request: NextRequest) {
  const stripe = billing()
  if (!stripe) return new NextResponse(null, { status: 404 })
  if (Number(request.headers.get('content-length') ?? 0) > 500_000) return new NextResponse(null, { status: 413 })
  const event = readEvent(stripe.config, await request.text(), request.headers.get('stripe-signature'))
  if (!event) return new NextResponse(null, { status: 400 })
  await handleStripeEvent(getDb(), stripe.api, stripe.config, event)
  return NextResponse.json({ received: true })
}
