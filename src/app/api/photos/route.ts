import { NextResponse, type NextRequest } from 'next/server'
import { getWriter } from '@/ai'
import { allow } from '@/auth/rate-limit'
import { billing, planAllows } from '@/billing/billing'
import { getDb } from '@/db/client'
import type { TenantContext } from '@/db/tenant'
import { getEnv } from '@/env'
import { addPhoto } from '@/photos/photos'
import { MAX_VIDEO_BYTES } from '@/photos/video'
import { localStorage } from '@/photos/storage'
import { writeNow } from '@/posts/draft'
import { currentUser, findBusinessId } from '@/web/current-user'
import { isSameOrigin } from '@/web/origin'

export async function POST(request: NextRequest) {
  const env = getEnv()
  const back = (status: string) => NextResponse.redirect(new URL(`/posts?status=${status}`, env.APP_URL), 303)

  if (!isSameOrigin(request.headers.get('origin'), env.APP_URL)) return new NextResponse(null, { status: 403 })
  const user = await currentUser()
  const businessId = user && (await findBusinessId(user.userId))
  if (!user || !businessId) return NextResponse.redirect(new URL('/signin', env.APP_URL), 303)

  // Refuse before reading the body. The extra allows for the form's own wrapping.
  const length = Number(request.headers.get('content-length'))
  if (!length) return new NextResponse(null, { status: 411 })
  // Videos are the largest thing accepted; photos are held to their own limit afterwards.
  if (length > MAX_VIDEO_BYTES + 100_000) return back('too_large')

  const db = getDb()
  if (!(await allow(db, `upload:${businessId}`, 60, 60 * 60_000, new Date()))) return back('rate_limited')

  const form = await request.formData()
  const file = form.get('photo')
  if (!(file instanceof File) || file.size === 0) return back('unsupported')

  const result = await addPhoto(db, localStorage(env.DATA_DIR), { userId: user.userId, businessId }, {
    data: Buffer.from(await file.arrayBuffer()),
    rightsConfirmed: form.get('rights') === 'on',
  })
  if (!result.ok) return back(result.reason)
  // The AI cannot watch videos, so only photos get a post written for them.
  if (file.type.startsWith('video/')) return back('video_added')
  if (form.get('draft') !== 'on') return back('added')
  return back(await draftFor({ userId: user.userId, businessId }, result.id))
}

/** Writes a draft about the new photo. It waits for approval like any other. */
async function draftFor(ctx: TenantContext, photoId: string) {
  const db = getDb()
  if (billing() && !(await planAllows(db, ctx))) return 'added_no_plan'
  const deps = { writer: getWriter(), storage: localStorage(getEnv().DATA_DIR) }
  const written = await writeNow(db, deps, ctx, { text: '', useAi: true, photoId })
  return written.ok ? 'added_drafted' : (`added_${written.reason}` as const)
}
