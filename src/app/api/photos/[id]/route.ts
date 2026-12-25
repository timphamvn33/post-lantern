import { NextResponse, type NextRequest } from 'next/server'
import { getDb } from '@/db/client'
import { getEnv } from '@/env'
import { getMedia } from '@/photos/photos'
import { localStorage } from '@/photos/storage'
import { currentUser, findBusinessId } from '@/web/current-user'

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser()
  const businessId = user && (await findBusinessId(user.userId))
  // Same answer for "not signed in", "not yours" and "does not exist".
  const media =
    user && businessId
      ? await getMedia(getDb(), localStorage(getEnv().DATA_DIR), { userId: user.userId, businessId }, (await params).id)
      : null
  if (!media) return new NextResponse(null, { status: 404 })
  const headers: Record<string, string> = {
    'Content-Type': media.type,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'",
    'Accept-Ranges': 'bytes',
  }
  // Video players ask for one part at a time, and Safari will not play without it.
  const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get('range') ?? '')
  if (range) {
    const size = media.data.length
    const start = Number(range[1])
    const end = Math.min(range[2] ? Number(range[2]) : size - 1, size - 1)
    if (start > end) return new NextResponse(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
    return new NextResponse(new Uint8Array(media.data.subarray(start, end + 1)), {
      status: 206,
      headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}` },
    })
  }
  return new NextResponse(new Uint8Array(media.data), { headers })
}
