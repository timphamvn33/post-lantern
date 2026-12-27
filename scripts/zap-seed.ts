// Seeds one signed-in business in a throwaway database and prints its session token.
import { drizzle } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'
import { startSession } from '@/auth/session'
import { createBusiness } from '@/business/profile'
import * as schema from '@/db/schema'

async function main() {
  const url = process.env.DATABASE_URL ?? ''
  if (!url.includes(':55432/')) throw new Error('Only for the throwaway database')
  const pool = new Pool({ connectionString: url })
  const db = drizzle(pool, { schema })
  const [user] = await db.insert(schema.users).values({ email: 'zap@example.com' }).returning()
  await createBusiness(db, user.id, {
    profile: { name: 'Scan Test', type: 'salon', timezone: 'America/New_York' },
    aiConsent: true,
    notRestricted: true,
  })
  process.stdout.write(await startSession(db, user.id, new Date()))
  await pool.end()
}
void main()
