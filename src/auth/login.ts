import { safely } from '@/db/errors'
import { and, eq, gt, isNull } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '@/db/client'
import { loginTokens, users } from '@/db/schema'
import type { Mailer } from '@/mail/mailer'
import { allow } from './rate-limit'
import { startSession } from './session'
import { hashToken, newToken } from './tokens'

const LINK_MINUTES = 15
const emailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254))

export type LoginRequestResult = { ok: true } | { ok: false; reason: 'invalid_email' | 'rate_limited' }

async function requestLoginQuery(
  db: Db,
  mailer: Mailer,
  input: { email: string; ip: string; appUrl: string },
  now = new Date(),
): Promise<LoginRequestResult> {
  const parsed = emailSchema.safeParse(input.email)
  if (!parsed.success) return { ok: false, reason: 'invalid_email' }
  const email = parsed.data

  const ipAllowed = await allow(db, `login:ip:${input.ip}`, 20, 60 * 60_000, now)
  if (!ipAllowed || !(await allow(db, `login:email:${email}`, 5, LINK_MINUTES * 60_000, now))) {
    return { ok: false, reason: 'rate_limited' }
  }

  const { token, hash } = newToken()
  const expiresAt = new Date(now.getTime() + LINK_MINUTES * 60_000)
  await db.insert(loginTokens).values({ tokenHash: hash, email, expiresAt })
  await mailer.sendLoginLink(email, `${input.appUrl}/signin/confirm?token=${token}`)
  return { ok: true }
}
export const requestLogin = safely(requestLoginQuery)

const usable = (token: string, now: Date) =>
  and(eq(loginTokens.tokenHash, hashToken(token)), isNull(loginTokens.usedAt), gt(loginTokens.expiresAt, now))

/** The address a link would sign in, without using the link. */
async function peekLoginQuery(db: Db, token: string, now = new Date()): Promise<string | null> {
  const [row] = await db.select({ email: loginTokens.email }).from(loginTokens).where(usable(token, now))
  return row?.email ?? null
}
export const peekLogin = safely(peekLoginQuery)

async function consumeLoginQuery(
  db: Db,
  token: string,
  now = new Date(),
): Promise<{ userId: string; sessionToken: string } | null> {
  // One statement claims the link, so two simultaneous uses cannot both succeed.
  const [claimed] = await db
    .update(loginTokens)
    .set({ usedAt: now })
    .where(usable(token, now))
    .returning({ email: loginTokens.email })
  if (!claimed) return null

  await db.insert(users).values({ email: claimed.email }).onConflictDoNothing()
  const [user] = await db.select({ id: users.id }).from(users).where(eq(users.email, claimed.email))
  return { userId: user.id, sessionToken: await startSession(db, user.id, now) }
}
export const consumeLogin = safely(consumeLoginQuery)
