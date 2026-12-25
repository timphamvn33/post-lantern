import { safely } from '@/db/errors'
import { and, eq, gt, lt, count, sql } from 'drizzle-orm'
import type { Db } from '@/db/client'
import { rateEvents } from '@/db/schema'

/** True and records the attempt when fewer than `limit` attempts happened in the window. */
async function allowQuery(db: Db, key: string, limit: number, windowMs: number, now: Date): Promise<boolean> {
  return db.transaction(async (tx) => {
    // Serialise attempts for one key so parallel requests cannot all pass.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${key}))`)
    const since = new Date(now.getTime() - windowMs)
    await tx.delete(rateEvents).where(and(eq(rateEvents.key, key), lt(rateEvents.at, since)))
    const [row] = await tx
      .select({ n: count() })
      .from(rateEvents)
      .where(and(eq(rateEvents.key, key), gt(rateEvents.at, since)))
    if (row.n >= limit) return false
    await tx.insert(rateEvents).values({ key, at: now })
    return true
  })
}
export const allow = safely(allowQuery)
