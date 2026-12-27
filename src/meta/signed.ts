import { createHmac, timingSafeEqual } from 'node:crypto'

function same(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && timingSafeEqual(a, b)
}

/** The `signed_request` Meta posts to the data deletion callback. */
export function parseSignedRequest(signed: string, appSecret: string): { userId: string } | null {
  const [signature, payload] = signed.split('.')
  if (!signature || !payload) return null
  const expected = createHmac('sha256', appSecret).update(payload).digest()
  if (!same(Buffer.from(signature, 'base64url'), expected)) return null
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
    if (data.algorithm !== 'HMAC-SHA256' || typeof data.user_id !== 'string') return null
    return { userId: data.user_id }
  } catch {
    return null
  }
}

/** `X-Hub-Signature-256` over the raw request body. Check it before parsing anything. */
export function verifyWebhookSignature(rawBody: string, header: string | null, appSecret: string): boolean {
  if (!header?.startsWith('sha256=')) return false
  return same(Buffer.from(header.slice(7), 'hex'), createHmac('sha256', appSecret).update(rawBody).digest())
}
