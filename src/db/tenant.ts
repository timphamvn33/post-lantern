import { sql } from 'drizzle-orm'
import type { Db, Tx } from './client'
import { withoutData } from './errors'

export type TenantContext = { userId: string; businessId: string }

/**
 * Runs `fn` as the restricted role, limited to one business by row-level security.
 * Every read or write of business data goes through here.
 * The IDs must come from the session and membership, never from a request.
 */
export async function withTenant<T>(db: Db, ctx: TenantContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`set local role app_user`)
      await tx.execute(
        sql`select set_config('app.user_id', ${ctx.userId}, true), set_config('app.business_id', ${ctx.businessId}, true)`,
      )
      return fn(tx)
    })
  } catch (error) {
    throw withoutData(error)
  }
}
