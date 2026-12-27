import { randomUUID } from 'node:crypto'
import { mkdtemp, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { beforeEach, expect, test } from 'vitest'
import { createBusiness } from '@/business/profile'
import type { Db } from '@/db/client'
import { users } from '@/db/schema'
import type { TenantContext } from '@/db/tenant'
import { addPhoto, deletePhoto, getPhoto, listPhotos } from '@/photos/photos'
import { MAX_UPLOAD_BYTES, processImage } from '@/photos/process'
import { localStorage, type PhotoStorage } from '@/photos/storage'
import { createTestDb } from '../test/helpers/db'

let db: Db
let storage: PhotoStorage
let dir: string
let a: TenantContext
let b: TenantContext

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

const image = (width = 40, height = 20, color = '#c33') =>
  sharp({ create: { width, height, channels: 3, background: color } })

beforeEach(async () => {
  db = await createTestDb()
  dir = await mkdtemp(join(tmpdir(), 'fbap-'))
  storage = localStorage(dir)
  a = await business('a@x.com')
  b = await business('b@x.com')
})

test('location metadata is removed', async () => {
  const input = await image().withExif({ IFD3: { GPSLatitudeRef: 'N' } }).jpeg().toBuffer()
  expect((await sharp(input).metadata()).exif).toBeDefined()
  const result = await processImage(input)
  if (!result.ok) throw new Error(result.reason)
  expect((await sharp(result.data).metadata()).exif).toBeUndefined()
})

test('phone rotation is applied and large images are shrunk', async () => {
  const input = await image(4000, 2000).withMetadata({ orientation: 6 }).jpeg().toBuffer()
  expect(await processImage(input)).toMatchObject({ ok: true, width: 1024, height: 2048 })
})

test.each(['png', 'webp'] as const)('%s is accepted and stored as JPEG', async (format) => {
  const result = await processImage(await image()[format]().toBuffer())
  if (!result.ok) throw new Error(result.reason)
  expect((await sharp(result.data).metadata()).format).toBe('jpeg')
})

test('a text file, a GIF and a broken JPEG are unsupported', async () => {
  const gif = await image().gif().toBuffer()
  const broken = (await image(400, 400).jpeg().toBuffer()).subarray(0, 200)
  for (const input of [Buffer.from('not an image'), gif, broken]) {
    expect(await processImage(input)).toEqual({ ok: false, reason: 'unsupported' })
  }
})

test('HEIC is reported as heic', async () => {
  const input = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypheic'), Buffer.alloc(16)])
  expect(await processImage(input)).toEqual({ ok: false, reason: 'heic' })
})

test('over 10 MB or over 52 megapixels is too_large', async () => {
  expect(await processImage(Buffer.alloc(MAX_UPLOAD_BYTES + 1))).toEqual({ ok: false, reason: 'too_large' })
  expect(await processImage(await image(9000, 6000).png().toBuffer())).toEqual({ ok: false, reason: 'too_large' })
})

const upload = async (ctx: TenantContext, color = '#c33') =>
  addPhoto(db, storage, ctx, { data: await image(40, 20, color).jpeg().toBuffer(), rightsConfirmed: true })

test('same photo twice is stored once', async () => {
  const first = await upload(a)
  const second = await upload(a)
  expect(first).toEqual(second)
  expect(await listPhotos(db, a)).toHaveLength(1)
  expect(await readdir(join(dir, a.businessId))).toHaveLength(1)
})

test('upload without rights confirmation is refused', async () => {
  const data = await image().jpeg().toBuffer()
  expect(await addPhoto(db, storage, a, { data, rightsConfirmed: false })).toEqual({ ok: false, reason: 'rights' })
  expect(await listPhotos(db, a)).toHaveLength(0)
})

test('another business can neither read nor delete the photo', async () => {
  const added = await upload(a)
  if (!added.ok) throw new Error(added.reason)
  expect(await getPhoto(db, storage, b, added.id)).toBeNull()
  await deletePhoto(db, storage, b, added.id)
  expect(await getPhoto(db, storage, a, added.id)).not.toBeNull()
})

test('delete removes the row and the file', async () => {
  const added = await upload(a)
  if (!added.ok) throw new Error(added.reason)
  await deletePhoto(db, storage, a, added.id)
  expect(await listPhotos(db, a)).toHaveLength(0)
  expect(await readdir(join(dir, a.businessId))).toHaveLength(0)
})

test('a junk id gives null', async () => {
  expect(await getPhoto(db, storage, a, '../../etc/passwd')).toBeNull()
})

test('storage rejects keys that leave its folder', async () => {
  await expect(storage.put('../escape.jpg', Buffer.from('x'))).rejects.toThrow()
  await expect(storage.get('a/../../escape.jpg')).rejects.toThrow()
})

test('a 50 megapixel phone photo is accepted', async () => {
  const input = await image(8160, 6120).jpeg().toBuffer()
  expect(await processImage(input)).toMatchObject({ ok: true, width: 2048, height: 1536 })
})

test('a JPEG with the harmless header fault some phones write is accepted', async () => {
  const input = await image().jpeg().toBuffer()
  // In the start-of-scan header, "last coefficient" is written as 0 instead of 63.
  const lastCoefficient = input.indexOf(Buffer.from([0xff, 0xda])) + 12
  expect(input[lastCoefficient]).toBe(63)
  input[lastCoefficient] = 0
  expect(await processImage(input)).toMatchObject({ ok: true })
})
