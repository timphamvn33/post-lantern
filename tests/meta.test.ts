import { createHmac } from 'node:crypto'
import { describe, expect, test } from 'vitest'
import { graphClient } from '@/meta/graph'
import { parseSignedRequest, verifyWebhookSignature } from '@/meta/signed'

type Call = { url: URL; method: string; body: URLSearchParams | FormData | undefined }

function client(status: number, json: unknown, calls: Call[] = [], throws = false) {
  return graphClient({
    appId: 'app',
    appSecret: 'secret',
    fetch: async (input, init) => {
      calls.push({ url: new URL(String(input)), method: init?.method ?? 'GET', body: init?.body as URLSearchParams })
      if (throws) throw new Error('socket hang up')
      return new Response(typeof json === 'string' ? json : JSON.stringify(json), { status })
    },
  })
}

const proof = createHmac('sha256', 'secret').update('page-token').digest('hex')

describe('graph client', () => {
  test('posts text to the Page feed with the token and its proof in the body, not the address', async () => {
    const calls: Call[] = []
    const result = await client(200, { id: 'p_1' }, calls).publishText('p', 'page-token', 'Hello')
    expect(result).toEqual({ postId: 'p_1' })
    expect(calls[0].url.pathname).toBe('/v27.0/p/feed')
    expect(calls[0].url.search).toBe('')
    const body = calls[0].body as URLSearchParams
    expect(body.get('message')).toBe('Hello')
    expect(body.get('access_token')).toBe('page-token')
    expect(body.get('appsecret_proof')).toBe(proof)
  })

  test('uploads a photo as a file with a caption and returns the post id, not the photo id', async () => {
    const calls: Call[] = []
    const result = await client(200, { id: 'photo9', post_id: 'p_2' }, calls).publishPhoto('p', 'page-token', 'Hi', Buffer.from('jpg'))
    expect(result).toEqual({ postId: 'p_2' })
    const body = calls[0].body as FormData
    expect(body.get('caption')).toBe('Hi')
    expect(body.get('source')).toBeInstanceOf(Blob)
  })

  test('asks only for the three posting permissions, with state', () => {
    const url = new URL(client(200, {}).loginUrl('st', 'http://localhost:3000/api/meta/callback', false))
    expect(url.origin + url.pathname).toBe('https://www.facebook.com/v27.0/dialog/oauth')
    expect(url.searchParams.get('scope')).toBe('pages_show_list,pages_read_engagement,pages_manage_posts,business_management')
    expect(url.searchParams.get('state')).toBe('st')
  })

  test.each([
    [400, { error: { code: 190 } }, 'auth'],
    [403, { error: { code: 200 } }, 'permission'],
    [400, { error: { code: 613 } }, 'rate'],
    [400, { error: { code: 100 } }, 'rejected'],
    [500, { error: { code: 1 } }, 'unknown'],
    [502, 'bad gateway', 'unknown'],
    [200, {}, 'unknown'],
  ])('reports status %i %j as %s', async (status, body, kind) => {
    await expect(client(status, body).publishText('p', 't', 'm')).rejects.toMatchObject({ kind })
  })

  test('a dropped connection is an unknown outcome and the message carries no token', async () => {
    const error = await client(200, {}, [], true).publishText('p', 'page-token', 'm').catch((e) => e)
    expect(error.kind).toBe('unknown')
    expect(String(error.message)).not.toContain('page-token')
  })
})

describe('messages signed by Meta', () => {
  const sign = (payload: object, secret = 'secret') => {
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url')
    return `${createHmac('sha256', secret).update(body).digest('base64url')}.${body}`
  }
  test('reads a genuine data deletion request', () => {
    expect(parseSignedRequest(sign({ algorithm: 'HMAC-SHA256', user_id: '42' }), 'secret')).toEqual({ userId: '42' })
  })
  test('refuses a forged or broken one', () => {
    expect(parseSignedRequest(sign({ algorithm: 'HMAC-SHA256', user_id: '42' }, 'other'), 'secret')).toBeNull()
    expect(parseSignedRequest(sign({ algorithm: 'none', user_id: '42' }), 'secret')).toBeNull()
    expect(parseSignedRequest('junk', 'secret')).toBeNull()
    expect(parseSignedRequest('a.b', 'secret')).toBeNull()
  })
  test('checks the webhook signature over the exact bytes', () => {
    const header = `sha256=${createHmac('sha256', 'secret').update('{"a":1}').digest('hex')}`
    expect(verifyWebhookSignature('{"a":1}', header, 'secret')).toBe(true)
    expect(verifyWebhookSignature('{"a": 1}', header, 'secret')).toBe(false)
    expect(verifyWebhookSignature('{"a":1}', null, 'secret')).toBe(false)
    expect(verifyWebhookSignature('{"a":1}', 'sha256=00', 'secret')).toBe(false)
  })
})
