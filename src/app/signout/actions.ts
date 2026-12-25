'use server'

import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { endSession } from '@/auth/session'
import { getDb } from '@/db/client'
import { clearSessionCookie, sessionCookieName } from '@/web/current-user'

export async function signOut() {
  const jar = await cookies()
  const token = jar.get(sessionCookieName)?.value
  if (token) await endSession(getDb(), token)
  await clearSessionCookie()
  redirect('/signin')
}
