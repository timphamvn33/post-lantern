import { NextResponse, type NextRequest } from 'next/server'
import { getWriter } from '@/ai'
import { allow } from '@/auth/rate-limit'
import { billing, planAllows, postsPerWeek } from '@/billing/billing'
import { getDb } from '@/db/client'
import { getEnv } from '@/env'
import { addPhoto } from '@/photos/photos'
import { localStorage } from '@/photos/storage'
import { MAX_VIDEO_BYTES } from '@/photos/video'
import { PLAN_DAYS, savePlanned } from '@/posts/plan'
import { currentUser, findBusinessId } from '@/web/current-user'
import { isSameOrigin } from '@/web/origin'

/** Saves one box of the table. */
export async function POST(request: NextRequest) {
  const env = getEnv()
  if (!isSameOrigin(request.headers.get('origin'), env.APP_URL)) return new NextResponse(null, { status: 403 })
  const user = await currentUser()
  const businessId = user && (await findBusinessId(user.userId))
  if (!user || !businessId) return NextResponse.redirect(new URL('/signin', env.APP_URL), 303)

  let days = PLAN_DAYS[0]
  const back = (status: string) => NextResponse.redirect(new URL(`/posts?plan=${days}&status=${status}`, env.APP_URL), 303)

  // Refuse before reading the body. The extra allows for the form's own wrapping.
  const length = Number(request.headers.get('content-length'))
  if (!length) return new NextResponse(null, { status: 411 })
  if (length > MAX_VIDEO_BYTES + 100_000) return back('too_large')

  const form = await request.formData()
  const field = (name: string) => String(form.get(name) ?? '')
  days = PLAN_DAYS.find((d) => d === Number(field('days'))) ?? days

  const ctx = { userId: user.userId, businessId }
  const db = getDb()
  const storage = localStorage(env.DATA_DIR)
  const useAi = form.get('useAi') === 'on'
  if (useAi && billing() && !(await planAllows(db, ctx))) return back('no_plan')

  let photoId = field('photoId') || null
  const file = form.get('file')
  if (file instanceof File && file.size > 0) {
    if (!(await allow(db, `upload:${businessId}`, 60, 60 * 60_000, new Date()))) return back('rate_limited')
    const added = await addPhoto(db, storage, ctx, {
      data: Buffer.from(await file.arrayBuffer()),
      rightsConfirmed: form.get('rights') === 'on',
    })
    if (!added.ok) return back(added.reason)
    photoId = added.id
  }

  const result = await savePlanned(
    db,
    { writer: getWriter(), storage },
    ctx,
    {
      id: field('id') || undefined,
      date: field('date'),
      time: field('time'),
      days,
      text: field('message').replaceAll('\r\n', '\n').slice(0, 2000),
      useAi,
      photoId,
    },
    { limit: await postsPerWeek(db, ctx) },
  )
  if (!result.ok) return back(`plan_${result.reason}`)
  return back(result.post.status === 'DRAFT' ? 'planned' : 'saved')
}
