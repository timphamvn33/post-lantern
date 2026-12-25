import { randomUUID } from 'node:crypto'
import { createBusiness } from '@/business/profile'
import type { Db } from '@/db/client'
import { users } from '@/db/schema'
import type { TenantContext } from '@/db/tenant'

export async function makeBusiness(db: Db, email: string, profile: Record<string, unknown> = {}): Promise<TenantContext> {
  const userId = randomUUID()
  await db.insert(users).values({ id: userId, email })
  const result = await createBusiness(db, userId, {
    profile: { name: 'Rose Nails', type: 'salon', timezone: 'America/New_York', ...profile },
    aiConsent: true,
    notRestricted: true,
  })
  if (!result.ok) throw new Error('setup failed')
  return { userId, businessId: result.businessId }
}
