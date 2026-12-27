import { NextResponse, type NextRequest } from 'next/server'
import { getDb } from '@/db/client'
import { getEnv, tokenKey } from '@/env'
import { getMeta } from '@/meta'
import { MetaError } from '@/meta/client'
import { finishLogin } from '@/meta/connect'
import { currentUser, findBusinessId } from '@/web/current-user'
import { stateCookie } from '@/web/oauth'

export async function GET(request: NextRequest) {
  const env = getEnv()
  const back = (status: string) => {
    const response = NextResponse.redirect(new URL(`/connect?status=${status}`, env.APP_URL), 303)
    response.cookies.set(stateCookie.name, '', { ...stateCookie.options, maxAge: 0 })
    return response
  }
  const user = await currentUser()
  const businessId = user && (await findBusinessId(user.userId))
  if (!user || !businessId) return NextResponse.redirect(new URL('/signin', env.APP_URL), 303)

  const query = request.nextUrl.searchParams
  const state = request.cookies.get(stateCookie.name)?.value
  if (!state || query.get('state') !== state) return back('expired')
  const code = query.get('code')
  const meta = getMeta(env)
  if (!code || !meta) return back('cancelled')

  try {
    const found = await finishLogin(getDb(), meta, tokenKey(env), { userId: user.userId, businessId }, code, `${env.APP_URL}/api/meta/callback`)
    return back(found ? 'choose' : 'no_pages')
  } catch (error) {
    if (error instanceof MetaError) return back('failed')
    throw error
  }
}
