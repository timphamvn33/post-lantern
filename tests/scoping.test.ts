import { randomUUID } from 'node:crypto'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sql } from 'drizzle-orm'
import sharp from 'sharp'
import { beforeEach, expect, test } from 'vitest'
import { hasConsent } from '@/business/consent'
import { createBusiness } from '@/business/profile'
import type { Db } from '@/db/client'
import { consents, users } from '@/db/schema'
import type { TenantContext } from '@/db/tenant'
import { addFact, deleteFact, listFacts } from '@/facts/facts'
import { addPhoto, deletePhoto, getPhoto, listPhotos } from '@/photos/photos'
import { localStorage, type PhotoStorage } from '@/photos/storage'
import { createTestDb } from '../test/helpers/db'

// The design asks for two layers. These switch row-level security off to prove the first one.
let db: Db
let storage: PhotoStorage
let a: TenantContext
let b: TenantContext
let factA: string
let photoA: string
let data: Buffer

async function business(email: string): Promise<TenantContext> {
  const userId = randomUUID()
  await db.insert(users).values({ id: userId, email })
  const result = await createBusiness(db, userId, {
    profile: { name: 'Rose Nails', type: 'salon', timezone: 'America/New_York' },
    aiConsent: true,
    notRestricted: true,
  })
  if (!result.ok) throw new Error('setup failed')
  return { userId, businessId: result.businessId }
}

beforeEach(async () => {
  db = await createTestDb()
  storage = localStorage(await mkdtemp(join(tmpdir(), 'fbap-')))
  a = await business('a@x.com')
  b = await business('b@x.com')
  for (const table of ['facts', 'photos', 'consents']) {
    await db.execute(sql.raw(`alter table ${table} disable row level security`))
  }
  data = await sharp({ create: { width: 40, height: 20, channels: 3, background: '#c33' } }).jpeg().toBuffer()
  const fact = await addFact(db, a, { kind: 'other', label: 'Walk-ins welcome' })
  const photo = await addPhoto(db, storage, a, { data, rightsConfirmed: true })
  if (!fact.ok || !photo.ok) throw new Error('setup failed')
  factA = fact.id
  photoA = photo.id
})

test('facts are filtered by business', async () => {
  expect(await listFacts(db, b)).toHaveLength(0)
  await deleteFact(db, b, factA)
  expect(await listFacts(db, a)).toHaveLength(1)
})

test('photos are filtered by business', async () => {
  expect(await listPhotos(db, b)).toHaveLength(0)
  expect(await getPhoto(db, storage, b, photoA)).toBeNull()
  await deletePhoto(db, storage, b, photoA)
  expect(await listPhotos(db, a)).toHaveLength(1)
})

test('the same picture from another business is stored as its own', async () => {
  const added = await addPhoto(db, storage, b, { data, rightsConfirmed: true })
  expect(added.ok && added.id).not.toBe(photoA)
  expect(await listPhotos(db, b)).toHaveLength(1)
})

test('consent is filtered by business', async () => {
  await db.delete(consents).where(sql`business_id = ${b.businessId}`)
  expect(await hasConsent(db, b, 'ai_processing')).toBe(false)
})
