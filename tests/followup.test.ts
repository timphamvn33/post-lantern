import { sql } from 'drizzle-orm'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, test } from 'vitest'
import { fakeWriter } from '@/ai/fake'
import type { Writer } from '@/ai/writer'
import { requestLogin } from '@/auth/login'
import type { Db } from '@/db/client'
import { DatabaseError, explain } from '@/db/errors'
import type { TenantContext } from '@/db/tenant'
import { graphClient } from '@/meta/graph'
import { localStorage } from '@/photos/storage'
import { rewritePost, writeNow } from '@/posts/draft'
import { createTestDb } from '../test/helpers/db'
import { makeBusiness } from '../test/helpers/seed'

const now = new Date('2026-12-24T17:00:00Z')

describe('writing a post again', () => {
  let db: Db
  let ctx: TenantContext

  beforeEach(async () => {
    db = await createTestDb()
    ctx = await makeBusiness(db, 'a@example.com')
  })

  test('keeps the notes the owner gave the first time', async () => {
    const notes: (string | null)[] = []
    const base = fakeWriter()
    const writer: Writer = { ...base, write: (input) => (notes.push(input.note), base.write(input)) }
    const deps = { writer, storage: localStorage(await mkdtemp(join(tmpdir(), 'fbap-'))) }
    const made = await writeNow(db, deps, ctx, { text: 'new puppy in the shop', useAi: true }, now)
    if (!made.ok) throw new Error(made.reason)
    expect(await rewritePost(db, deps, ctx, made.post.id, now)).toBe(true)
    expect(notes).toEqual(['new puppy in the shop', 'new puppy in the shop'])
  })
})

describe('listing Pages', () => {
  test('follows Facebook to the next page of results', async () => {
    const cursors: (string | null)[] = []
    const client = graphClient({
      appId: 'app',
      appSecret: 'secret',
      fetch: async (input) => {
        const after = new URL(String(input)).searchParams.get('after')
        cursors.push(after)
        const id = after ? '2' : '1'
        const paging = after ? { cursors: { after: 'end' } } : { cursors: { after: 'next1' }, next: 'https://graph.facebook.com/next' }
        return new Response(JSON.stringify({ data: [{ id, name: `Page ${id}`, access_token: 't', tasks: [] }], paging }))
      },
    })
    expect((await client.listPages('user-token')).map((p) => p.id)).toEqual(['1', '2'])
    expect(cursors).toEqual([null, 'next1'])
  })
})

describe('database errors', () => {
  test('a failed sign-in query does not quote the email address', async () => {
    const db = await createTestDb()
    await db.execute(sql`drop table login_tokens cascade`)
    const failed = await requestLogin(db, { sendLoginLink: async () => {}, send: async () => {} }, {
      email: 'secret.person@example.com', ip: '1.2.3.4', appUrl: 'http://localhost:3000',
    }).catch((e: unknown) => e)
    expect(failed).toBeInstanceOf(DatabaseError)
    expect(String((failed as Error).stack)).not.toContain('secret.person')
    expect((failed as Error).cause).toBeUndefined()
  })

  test.each([
    ['28P01', 'password'],
    ['ECONNREFUSED', 'not running'],
    ['42P01', 'pnpm db:migrate'],
    ['42703', 'pnpm db:migrate'],
  ])('%s is explained in plain words without the query', (code, words) => {
    const error = new Error('Failed query: select secret', { cause: Object.assign(new Error('boom'), { code }) })
    expect(explain(error)).toContain(words)
    expect(explain(error)).not.toContain('secret')
  })

  test('an unknown error gives only its kind', () => {
    expect(explain(new TypeError('secret text'))).toBe('TypeError')
  })
})
