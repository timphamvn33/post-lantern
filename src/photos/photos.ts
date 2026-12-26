import { randomUUID } from 'node:crypto'
import { and, count, desc, eq } from 'drizzle-orm'
import { z } from 'zod'
import { audit } from '@/db/audit'
import type { Db } from '@/db/client'
import { isUniqueViolation } from '@/db/errors'
import { photos, posts } from '@/db/schema'
import { withTenant, type TenantContext } from '@/db/tenant'
import { processImage } from './process'
import { isVideo, processVideo } from './video'
import type { PhotoStorage } from './storage'

export const MAX_PHOTOS = 200
// Far larger than photos, so fewer are kept.
export const MAX_VIDEOS = 20

export type AddPhotoResult =
  | { ok: true; id: string }
  | { ok: false; reason: 'rights' | 'limit' | 'video_limit' | 'too_large' | 'unsupported' | 'heic' | 'video_length' }

export async function addPhoto(
  db: Db,
  storage: PhotoStorage,
  ctx: TenantContext,
  input: { data: Buffer; rightsConfirmed: boolean; generated?: boolean },
): Promise<AddPhotoResult> {
  if (!input.rightsConfirmed) return { ok: false, reason: 'rights' }
  const video = isVideo(input.data) ? processVideo(input.data) : null
  const image = video ?? (await processImage(input.data))
  if (!image.ok) return image
  const kind = video ? 'video' : 'photo'
  const extension = video?.ok ? video.extension : 'jpg'

  const save = () => withTenant(db, ctx, async (tx): Promise<AddPhotoResult> => {
    const [existing] = await tx.select({ id: photos.id })
      .from(photos)
      .where(and(eq(photos.businessId, ctx.businessId), eq(photos.sha256, image.sha256)))
    if (existing) return { ok: true, id: existing.id }
    const [{ n }] = await tx.select({ n: count() }).from(photos).where(eq(photos.businessId, ctx.businessId))
    if (n >= MAX_PHOTOS) return { ok: false, reason: 'limit' }
    if (video) {
      const [videos] = await tx.select({ n: count() }).from(photos).where(and(eq(photos.businessId, ctx.businessId), eq(photos.kind, 'video')))
      if (videos.n >= MAX_VIDEOS) return { ok: false, reason: 'video_limit' }
    }

    const storageKey = `${ctx.businessId}/${randomUUID()}.${extension}`
    const [row] = await tx
      .insert(photos)
      .values({
        businessId: ctx.businessId,
        storageKey,
        kind,
        sha256: image.sha256,
        width: image.width,
        height: image.height,
        bytes: image.data.length,
        rightsConfirmedAt: new Date(),
        generated: input.generated ?? false,
      })
      .returning({ id: photos.id })
    await audit(tx, { ...ctx, action: 'photo.added', targetId: row.id })
    // Inside the transaction: if the file cannot be written, the row is not kept.
    await storage.put(storageKey, image.data)
    return { ok: true, id: row.id }
  })

  try {
    return await save()
  } catch (error) {
    // Another request stored the same picture first; the second attempt finds it.
    if (!isUniqueViolation(error)) throw error
    return save()
  }
}

export async function listPhotos(db: Db, ctx: TenantContext) {
  return withTenant(db, ctx, (tx) => 
    tx.select().from(photos).where(eq(photos.businessId, ctx.businessId)).orderBy(desc(photos.createdAt)),
  )
}

export type Media = { data: Buffer; kind: 'photo' | 'video'; type: 'image/jpeg' | 'video/mp4' | 'video/quicktime' }

export async function getMedia(db: Db, storage: PhotoStorage, ctx: TenantContext, id: string): Promise<Media | null> {
  if (!z.uuid().safeParse(id).success) return null
  const [row] = await withTenant(db, ctx, (tx) =>
    tx
      .select({ storageKey: photos.storageKey, kind: photos.kind })
      .from(photos)
      .where(and(eq(photos.id, id), eq(photos.businessId, ctx.businessId))),
  )
  if (!row) return null
  const type = row.kind === 'photo' ? 'image/jpeg' : row.storageKey.endsWith('.mov') ? 'video/quicktime' : 'video/mp4'
  return { data: await storage.get(row.storageKey), kind: row.kind, type }
}

export async function getPhoto(db: Db, storage: PhotoStorage, ctx: TenantContext, id: string): Promise<Buffer | null> {
  return (await getMedia(db, storage, ctx, id))?.data ?? null
}

export async function deletePhoto(db: Db, storage: PhotoStorage, ctx: TenantContext, id: string): Promise<void> {
  if (!z.uuid().safeParse(id).success) return
  const removed = await withTenant(db, ctx, async (tx) => {
    // The owner approved the post with this photo, so it needs approval again without it.
    await tx
      .update(posts)
      .set({ status: 'PENDING_APPROVAL', approvedAt: null, approvedBy: null })
      .where(and(eq(posts.businessId, ctx.businessId), eq(posts.photoId, id), eq(posts.status, 'APPROVED')))
    const [row] = await tx
      .delete(photos)
      .where(and(eq(photos.id, id), eq(photos.businessId, ctx.businessId)))
      .returning({ storageKey: photos.storageKey })
    if (row) await audit(tx, { ...ctx, action: 'photo.deleted', targetId: id })
    return row
  })
  if (removed) await storage.delete(removed.storageKey)
}
