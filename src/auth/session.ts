import { and, eq, gt } from 'drizzle-orm'
import type { Db } from '@/db/client'
import { sessions } from '@/db/schema'
import { hashToken, newToken } from './tokens'

export const SESSION_DAYS = 30

export async function startSession(db: Db, userId: string, now: Date): Promise<string> {
  const { token, hash } = newToken()
  const expiresAt = new Date(now.getTime() + SESSION_DAYS * 86_400_000)
  await db.insert(sessions).values({ tokenHash: hash, userId, expiresAt })
  return token
}

export async function getSessionUser(db: Db, sessionToken: string, now = new Date()): Promise<{ userId: string } | null> {
  const [row] = await db
    .select({ userId: sessions.userId })
    .from(sessions)
    .where(and(eq(sessions.tokenHash, hashToken(sessionToken)), gt(sessions.expiresAt, now)))
  return row ?? null
}

export async function endSession(db: Db, sessionToken: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.tokenHash, hashToken(sessionToken)))
}
