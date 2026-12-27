import { NextResponse, type NextRequest } from 'next/server'
import { deleteFacebookData } from '@/account/account'
import { getDb } from '@/db/client'
import { getEnv } from '@/env'
import { parseSignedRequest } from '@/meta/signed'

/** Called by Meta, not by a browser: the signature is the proof, so there is no origin or session check. */
export async function POST(request: NextRequest) {
  const env = getEnv()
  if (!env.META_APP_SECRET) return new NextResponse(null, { status: 404 })
  if (Number(request.headers.get('content-length') ?? 0) > 20_000) return new NextResponse(null, { status: 413 })
  const form = await request.formData().catch(() => null)
  const signed = parseSignedRequest(String(form?.get('signed_request') ?? ''), env.META_APP_SECRET)
  if (!signed) return new NextResponse(null, { status: 400 })
  const code = await deleteFacebookData(getDb(), signed.userId)
  return NextResponse.json({ url: `${env.APP_URL}/data-deletion/${code}`, confirmation_code: code })
}
