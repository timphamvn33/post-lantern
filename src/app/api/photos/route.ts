import { NextResponse, type NextRequest } from 'next/server'
import { allow } from '@/auth/rate-limit'
import { getDb } from '@/db/client'
import { getEnv } from '@/env'
import { addPhoto } from '@/photos/photos'
import { MAX_VIDEO_BYTES } from '@/photos/video'
import { localStorage } from '@/photos/storage'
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
  const added = file.type.startsWith('video/') ? 'video_added' : 'added'
  return back(result.ok ? added : result.reason)
}
