import { and, eq, isNull } from 'drizzle-orm'
import type { Db } from '@/db/client'
import { consents } from '@/db/schema'
import { withTenant, type TenantContext } from '@/db/tenant'

export const AI_CONSENT_VERSION = '2026-12-25'
export const AI_CONSENT_TEXT =
  'I agree that my business details and photos are sent to Google (Gemini), our AI provider, to write post drafts.'

export async function hasConsent(db: Db, ctx: TenantContext, kind: 'ai_processing'): Promise<boolean> {
  const rows = await withTenant(db, ctx, (tx) =>
    tx.select({ id: consents.id }).from(consents).where(
      and(eq(consents.businessId, ctx.businessId), eq(consents.kind, kind), isNull(consents.revokedAt),
        eq(consents.version, AI_CONSENT_VERSION)),
    ),
  )
  return rows.length > 0
}
