import { NextResponse, type NextRequest } from 'next/server'
import { getDb } from '@/db/client'
import { getEnv } from '@/env'
import { receive } from '@/inbox/inbox'
import { verifyWebhookSignature } from '@/meta/signed'

/** Meta's subscription check. */
export async function GET(request: NextRequest) {
  const env = getEnv()
  const query = request.nextUrl.searchParams
  const ok =
    env.META_INBOX &&
    env.META_WEBHOOK_VERIFY_TOKEN &&
    query.get('hub.mode') === 'subscribe' &&
    query.get('hub.verify_token') === env.META_WEBHOOK_VERIFY_TOKEN
  if (!ok) return new NextResponse(null, { status: 403 })
  return new NextResponse(query.get('hub.challenge') ?? '', { headers: { 'Content-Type': 'text/plain' } })
}

export async function POST(request: NextRequest) {
  const env = getEnv()
  if (!env.META_INBOX || !env.META_APP_SECRET) return new NextResponse(null, { status: 404 })
  if (Number(request.headers.get('content-length') ?? 0) > 1_000_000) return new NextResponse(null, { status: 413 })
  const raw = await request.text()
  // Verified over the exact bytes before anything is parsed.
  if (!verifyWebhookSignature(raw, request.headers.get('x-hub-signature-256'), env.META_APP_SECRET)) {
    return new NextResponse(null, { status: 403 })
  }
  let payload: unknown
  try {
    payload = JSON.parse(raw)
  } catch {
    return new NextResponse(null, { status: 400 })
  }
  await receive(getDb(), payload)
  return new NextResponse('EVENT_RECEIVED')
}
