import { NextResponse, type NextRequest } from 'next/server'
import { getDb } from '@/db/client'
import { getEnv } from '@/env'
import { getPhoto } from '@/photos/photos'
import { localStorage } from '@/photos/storage'
import { currentUser, findBusinessId } from '@/web/current-user'

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser()
  const businessId = user && (await findBusinessId(user.userId))
  // Same answer for "not signed in", "not yours" and "does not exist".
  const data =
    user && businessId
      ? await getPhoto(getDb(), localStorage(getEnv().DATA_DIR), { userId: user.userId, businessId }, (await params).id)
      : null
  if (!data) return new NextResponse(null, { status: 404 })
  return new NextResponse(new Uint8Array(data), {
    headers: {
      'Content-Type': 'image/jpeg',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'",
    },
  })
}
