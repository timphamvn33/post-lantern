import { NextResponse } from 'next/server'
import { getDb } from '@/db/client'
import { inboxAlerts } from '@/inbox/inbox'
import { currentUser, findBusinessId } from '@/web/current-user'

/** What the notification bell asks for every few seconds. */
export async function GET() {
  const user = await currentUser()
  const businessId = user && (await findBusinessId(user.userId))
  if (!user || !businessId) return new NextResponse(null, { status: 401 })
  return NextResponse.json(await inboxAlerts(getDb(), { userId: user.userId, businessId }), {
    headers: { 'Cache-Control': 'no-store' },
  })
}
