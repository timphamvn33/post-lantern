import { eq } from 'drizzle-orm'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { getSessionUser, SESSION_DAYS } from '@/auth/session'
import { getDb } from '@/db/client'
import { memberships } from '@/db/schema'
import type { TenantContext } from '@/db/tenant'

// The __Host- prefix needs https, which local development does not have.
export const sessionCookieName = process.env.NODE_ENV === 'production' ? '__Host-session' : 'session'

export async function setSessionCookie(token: string): Promise<void> {
  ;(await cookies()).set(sessionCookieName, token, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: process.env.NODE_ENV === 'production',
    maxAge: SESSION_DAYS * 86_400,
  })
}

export async function clearSessionCookie(): Promise<void> {
  // A __Host- cookie can only be removed by a header that is itself Secure.
  ;(await cookies()).set(sessionCookieName, '', {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 0,
  })
}

export async function currentUser(): Promise<{ userId: string } | null> {
  const token = (await cookies()).get(sessionCookieName)?.value
  return token ? getSessionUser(getDb(), token) : null
}

export async function requireUser(): Promise<{ userId: string }> {
  return (await currentUser()) ?? redirect('/signin')
}

export async function findBusinessId(userId: string): Promise<string | null> {
  // Runs before a tenant exists, so it filters by the signed-in user itself.
  const [row] = await getDb()
    .select({ businessId: memberships.businessId })
    .from(memberships)
    .where(eq(memberships.userId, userId))
  return row?.businessId ?? null
}

/** The business ID comes from the membership, never from the request. */
export async function requireBusiness(): Promise<TenantContext> {
  const { userId } = await requireUser()
  const businessId = (await findBusinessId(userId)) ?? redirect('/setup')
  return { userId, businessId }
}
