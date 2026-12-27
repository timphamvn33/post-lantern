import { NextResponse, type NextRequest } from 'next/server'
import { newToken } from '@/auth/tokens'
import { getEnv } from '@/env'
import { getMeta } from '@/meta'
import { currentUser, findBusinessId } from '@/web/current-user'
import { isSameOrigin } from '@/web/origin'
import { stateCookie } from '@/web/oauth'

export async function POST(request: NextRequest) {
  const env = getEnv()
  if (!isSameOrigin(request.headers.get('origin'), env.APP_URL)) return new NextResponse(null, { status: 403 })
  const user = await currentUser()
  if (!user || !(await findBusinessId(user.userId))) return new NextResponse(null, { status: 401 })
  const meta = getMeta(env)
  if (!meta) return NextResponse.redirect(new URL('/connect?status=unavailable', env.APP_URL), 303)

  const state = newToken().token
  const response = NextResponse.redirect(meta.loginUrl(state, `${env.APP_URL}/api/meta/callback`, env.META_INBOX), 303)
  response.cookies.set(stateCookie.name, state, stateCookie.options)
  return response
}
