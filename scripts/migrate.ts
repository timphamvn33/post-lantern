// Creates or updates the tables. Unlike drizzle-kit, it says what went wrong.
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { Pool } from 'pg'
import { explain } from '../src/db/errors'
import { loadSettings } from '../src/settings-file'

async function main() {
  loadSettings()
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is not set')
  const pool = new Pool({ connectionString: url })
  try {
    await migrate(drizzle(pool), { migrationsFolder: 'drizzle' })
    console.log('The database is up to date.')
  } finally {
    await pool.end()
  }
}

main().catch((error: unknown) => {
  const missing = error instanceof Error && error.message === 'DATABASE_URL is not set'
  console.error(`Could not update the database: ${missing ? error.message : explain(error)}`)
  process.exit(1)
})
