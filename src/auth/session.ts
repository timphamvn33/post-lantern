import { safely } from '@/db/errors'
import { and, eq, gt } from 'drizzle-orm'
import type { Db } from '@/db/client'
import { sessions } from '@/db/schema'
import { hashToken, newToken } from './tokens'

export const SESSION_DAYS = 30

async function startSessionQuery(db: Db, userId: string, now: Date): Promise<string> {
  const { token, hash } = newToken()
  const expiresAt = new Date(now.getTime() + SESSION_DAYS * 86_400_000)
  await db.insert(sessions).values({ tokenHash: hash, userId, expiresAt })
  return token
}
export const startSession = safely(startSessionQuery)

async function getSessionUserQuery(db: Db, sessionToken: string, now = new Date()): Promise<{ userId: string } | null> {
  const [row] = await db
    .select({ userId: sessions.userId })
    .from(sessions)
    .where(and(eq(sessions.tokenHash, hashToken(sessionToken)), gt(sessions.expiresAt, now)))
  return row ?? null
}
export const getSessionUser = safely(getSessionUserQuery)

async function endSessionQuery(db: Db, sessionToken: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.tokenHash, hashToken(sessionToken)))
}
export const endSession = safely(endSessionQuery)
