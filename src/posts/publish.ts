import { and, eq, exists, inArray, isNull, lt, lte, ne, sql } from 'drizzle-orm'
import { audit } from '@/db/audit'
import type { Db } from '@/db/client'
import { businesses, posts } from '@/db/schema'
import { withTenant, type TenantContext } from '@/db/tenant'
import { MetaError, type MetaClient } from '@/meta/client'
import { markNeedsReconnect, pageAccess } from '@/meta/connect'
import { getMedia } from '@/photos/photos'
import type { PhotoStorage } from '@/photos/storage'
import { approvePost, checkText, getPost, LATE_LIMIT_MS, listPosts, type Post } from './posts'
import type { Warning } from '@/db/schema'

export type PublishDeps = {
  meta: MetaClient
  key: Buffer
  storage: PhotoStorage
  /** Told Facebook's error code when it refuses a change, so the owner can be shown it. */
  refused?: (code?: number) => void
}
export type PublishResult = 'published' | 'skipped' | 'expired' | 'held' | 'no_connection' | 'retry' | 'failed' | 'unknown'
export type ChangeResult = 'done' | 'not_found' | 'no_connection' | 'held' | 'failed' | 'not_allowed' | 'unchanged'

const MAX_ATTEMPTS = 5
const STALE_MS = 10 * 60_000
const GIVE_UP_MS = 15 * 60_000

const sameText = (a: string, b: string) => a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim()
const mine = (ctx: TenantContext, id: string) => and(eq(posts.id, id), eq(posts.businessId, ctx.businessId))

async function set(db: Db, ctx: TenantContext, id: string, values: Partial<Post>, action?: string): Promise<void> {
  await withTenant(db, ctx, async (tx) => {
    await tx.update(posts).set(values).where(mine(ctx, id))
    if (action) await audit(tx, { ...ctx, action, targetId: id })
  })
}

async function send(db: Db, deps: PublishDeps, ctx: TenantContext, post: Post, page: { pageId: string; token: string }) {
  if (!post.photoId) return deps.meta.publishText(page.pageId, page.token, post.message)
  const media = (await getMedia(db, deps.storage, ctx, post.photoId))!
  return media.kind === 'video'
    ? deps.meta.publishVideo(page.pageId, page.token, post.message, media.data, media.type)
    : deps.meta.publishPhoto(page.pageId, page.token, post.message, media.data)
}

export async function publishPost(db: Db, deps: PublishDeps, ctx: TenantContext, id: string, now = new Date()): Promise<PublishResult> {
  const before = await getPost(db, ctx, id)
  if (!before || before.status !== 'APPROVED') return 'skipped'
  if (before.scheduledAt.getTime() < now.getTime() - LATE_LIMIT_MS) {
    await set(db, ctx, id, { status: 'EXPIRED' }, 'post.expired')
    return 'expired'
  }

  // Claim it in one statement, so only one caller can send it.
  const [post] = await withTenant(db, ctx, (tx) =>
    tx
      .update(posts)
      .set({ status: 'PUBLISHING', publishingAt: now, attempts: sql`${posts.attempts} + 1` })
      .where(
        and(
          mine(ctx, id),
          eq(posts.status, 'APPROVED'),
          lte(posts.scheduledAt, now),
          exists(
            tx.select({ id: businesses.id }).from(businesses).where(and(eq(businesses.id, ctx.businessId), isNull(businesses.stoppedAt))),
          ),
        ),
      )
      .returning(),
  )
  if (!post) return 'skipped'

  // Offers may have ended or been removed since approval.
  const warnings = await checkText(db, ctx, post.message, now)
  const unseen = (w: Warning) => !post.warnings.some((seen) => seen.code === w.code && seen.text === w.text)
  if (warnings.some((w) => w.level === 'block' || unseen(w))) {
    const held = { status: 'HELD', warnings, approvedAt: null, approvedBy: null, source: 'now', scheduledAt: now }
    await set(db, ctx, id, held, 'post.held')
    return 'held'
  }

  // Back to the queue, unless the owner pressed Stop while we were sending.
  const requeue = async (values: Partial<Post>) => {
    const [business] = await withTenant(db, ctx, (tx) =>
      tx.select({ stoppedAt: businesses.stoppedAt }).from(businesses).where(eq(businesses.id, ctx.businessId)),
    )
    await set(db, ctx, id, business.stoppedAt ? { status: 'CANCELLED', slotKey: null } : { status: 'APPROVED', ...values })
  }
  const waitForConnection = async () => {
    await requeue({ attempts: post.attempts - 1 })
    return 'no_connection' as const
  }
  const page = await pageAccess(db, deps.key, ctx)
  if (!page) return waitForConnection()

  let postId: string
  try {
    postId = (await send(db, deps, ctx, post, page)).postId
  } catch (error) {
    const kind = error instanceof MetaError ? error.kind : 'local'
    if (kind === 'unknown') {
      await set(db, ctx, id, { status: 'UNKNOWN', error: 'Facebook did not answer. Checking your Page.' }, 'post.unknown')
      return 'unknown'
    }
    if (kind === 'auth') {
      await markNeedsReconnect(db, ctx)
      return waitForConnection()
    }
    if (kind === 'rate' && post.attempts < MAX_ATTEMPTS) {
      // Wait longer each time.
      await requeue({ scheduledAt: new Date(now.getTime() + post.attempts * 15 * 60_000) })
      return 'retry'
    }
    const reason =
      kind === 'local' ? 'The photo or video could not be read.' : `Facebook refused the post. ${(error as Error).message}`
    await set(db, ctx, id, { status: 'FAILED', error: reason }, 'post.failed')
    return 'failed'
  }
  await set(db, ctx, id, { status: 'PUBLISHED', remotePostId: postId, publishedAt: now, error: null }, 'post.published')
  return 'published'
}

/** Looks on the Page for posts whose outcome we never learned. Never sends anything again. */
export async function recoverUnknown(db: Db, deps: PublishDeps, ctx: TenantContext, now = new Date()): Promise<void> {
  await withTenant(db, ctx, (tx) =>
    tx
      .update(posts)
      .set({ status: 'UNKNOWN' })
      .where(
        and(
          eq(posts.businessId, ctx.businessId),
          eq(posts.status, 'PUBLISHING'),
          lt(posts.publishingAt, new Date(now.getTime() - STALE_MS)),
        ),
      ),
  )
  const unknown = await listPosts(db, ctx, ['UNKNOWN'])
  if (unknown.length === 0) return
  const page = await pageAccess(db, deps.key, ctx)
  if (!page) return
  let remote
  try {
    remote = await deps.meta.recentPosts(page.pageId, page.token)
  } catch (error) {
    if (error instanceof MetaError) return
    throw error
  }
  for (const post of unknown) {
    const since = (post.publishingAt ?? now).getTime() - 5 * 60_000
    const taken = await withTenant(db, ctx, (tx) =>
      tx.select({ id: posts.remotePostId }).from(posts).where(and(eq(posts.businessId, ctx.businessId), ne(posts.id, post.id))),
    )
    const found = remote.find(
      (r) => sameText(r.message, post.message) && r.createdAt.getTime() >= since && !taken.some((t) => t.id === r.id),
    )
    if (found) {
      await set(db, ctx, post.id, { status: 'PUBLISHED', remotePostId: found.id, publishedAt: found.createdAt, error: null }, 'post.published')
    } else if ((post.publishingAt?.getTime() ?? 0) < now.getTime() - GIVE_UP_MS) {
      await set(db, ctx, post.id, { status: 'FAILED', error: 'We could not find it on your Page. Check your Page before approving it again.' }, 'post.failed')
    }
  }
}

export async function expirePosts(db: Db, ctx: TenantContext, now = new Date()): Promise<void> {
  const late = new Date(now.getTime() - LATE_LIMIT_MS)
  const waiting = inArray(posts.status, ['DRAFT', 'PENDING_APPROVAL', 'HELD'])
  const own = eq(posts.businessId, ctx.businessId)
  await withTenant(db, ctx, async (tx) => {
    // An unapproved planned or weekly draft expires at its time; the owner's own "post now" gets a day.
    await tx.update(posts).set({ status: 'EXPIRED' }).where(and(own, waiting, inArray(posts.source, ['weekly', 'plan']), lt(posts.scheduledAt, now)))
    await tx.update(posts).set({ status: 'EXPIRED' }).where(and(own, waiting, lt(posts.scheduledAt, late)))
    await tx.update(posts).set({ status: 'EXPIRED' }).where(and(own, eq(posts.status, 'APPROVED'), lt(posts.scheduledAt, late)))
  })
}

async function published(db: Db, deps: PublishDeps, ctx: TenantContext, id: string) {
  const post = await getPost(db, ctx, id)
  if (!post || post.status !== 'PUBLISHED' || !post.remotePostId) return 'not_found' as const
  const page = await pageAccess(db, deps.key, ctx)
  return page ? { postId: post.remotePostId, token: page.token } : ('no_connection' as const)
}

async function onFacebook(db: Db, deps: PublishDeps, ctx: TenantContext, call: () => Promise<void>) {
  try {
    await call()
    return 'done' as const
  } catch (error) {
    if (!(error instanceof MetaError)) throw error
    // The kind and code only: nothing of the post or the token.
    console.warn(error.message)
    deps.refused?.(error.code)
    if (error.kind === 'permission') return 'not_allowed' as const
    if (error.kind !== 'auth') return 'failed' as const
    await markNeedsReconnect(db, ctx)
    return 'no_connection' as const
  }
}

export async function editPublished(
  db: Db,
  deps: PublishDeps,
  ctx: TenantContext,
  id: string,
  message: string,
  now = new Date(),
): Promise<ChangeResult> {
  const target = await published(db, deps, ctx, id)
  if (typeof target === 'string') return target
  const warnings = await checkText(db, ctx, message, now)
  if (warnings.some((w) => w.level === 'block')) return 'held'
  const result = await onFacebook(db, deps, ctx, () => deps.meta.editPost(target.postId, target.token, message))
  if (result !== 'done') return result
  // Facebook can accept an edit and change nothing, so the Page is read back.
  let shown: string | null = null
  try {
    shown = await deps.meta.currentText(target.postId, target.token)
  } catch (error) {
    if (!(error instanceof MetaError)) throw error
  }
  if (shown !== null && !sameText(shown, message)) return 'unchanged'
  await set(db, ctx, id, { message, warnings }, 'post.edited_on_page')
  return result
}

export async function removePublished(db: Db, deps: PublishDeps, ctx: TenantContext, id: string): Promise<ChangeResult> {
  const target = await published(db, deps, ctx, id)
  if (typeof target === 'string') return target
  const result = await onFacebook(db, deps, ctx, () => deps.meta.deletePost(target.postId, target.token))
  if (result === 'done') await set(db, ctx, id, { status: 'CANCELLED' }, 'post.deleted_on_page')
  return result
}

/** The owner's "publish now": approval and publishing in one step, with the same checks. */
export async function publishNow(
  db: Db,
  deps: PublishDeps,
  ctx: TenantContext,
  id: string,
  options: { acknowledged?: boolean; version?: string; message?: string } = {},
  now = new Date(),
): Promise<PublishResult | 'needs_decision' | 'changed'> {
  const post = await getPost(db, ctx, id)
  if (!post) return 'skipped'
  if (post.status !== 'APPROVED') {
    const approval = await approvePost(db, ctx, id, options, now)
    if (approval === 'held' || approval === 'needs_decision' || approval === 'changed') return approval
    if (approval !== 'approved') return 'skipped'
  }
  await withTenant(db, ctx, (tx) => tx.update(posts).set({ scheduledAt: now }).where(and(mine(ctx, id), eq(posts.status, 'APPROVED'))))
  return publishPost(db, deps, ctx, id, now)
}
