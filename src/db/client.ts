import type { PgDatabase, PgQueryResultHKT, PgTransaction } from 'drizzle-orm/pg-core'
import type { ExtractTablesWithRelations } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'
import { getEnv } from '@/env'
import * as schema from './schema'

/** Satisfied by node-postgres in the app and by PGlite in tests. */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>
export type Tx = PgTransaction<PgQueryResultHKT, typeof schema, ExtractTablesWithRelations<typeof schema>>

// Kept on globalThis so development reloads do not open a new pool each time.
const holder = globalThis as unknown as { fbAutopilotDb?: Db }

export function getDb(): Db {
  if (!holder.fbAutopilotDb) {
    const pool = new Pool({ connectionString: getEnv().DATABASE_URL })
    // An idle connection dropped by the server would otherwise end the process.
    pool.on('error', (error) => console.error(`Database connection lost: ${error.name}`))
    holder.fbAutopilotDb = drizzle(pool, { schema })
  }
  return holder.fbAutopilotDb
}
