import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { audit } from '@/db/audit'
import type { Db } from '@/db/client'
import { businesses, consents, locations, memberships } from '@/db/schema'
import { withTenant, type TenantContext } from '@/db/tenant'
import { AI_CONSENT_VERSION } from './consent'
import { findRestricted } from './eligibility'
import { BUSINESS_TYPES, TONES, US_TIMEZONES } from './options'

export { BUSINESS_TYPES }

const RESTRICTED_MESSAGE = 'We cannot accept alcohol, cannabis, medical or financial businesses yet.'
const text = (max: number) => z.string().trim().max(max, `Use at most ${max} characters`).default('')

const fields = z
  .object({
    name: z.string().trim().min(1, 'Enter your business name').max(80, 'Use at most 80 characters'),
    type: z.enum(BUSINESS_TYPES, { error: 'Choose a business type' }).default('other'),
    description: text(500),
    services: text(1000),
    hours: text(300),
    tone: z.enum(TONES).default('friendly'),
    timezone: z.enum(US_TIMEZONES, { error: 'Choose a United States time zone' }),
    topics: z.array(z.string().trim().min(1).max(80, 'Each topic can be 80 characters')).max(10, 'Use at most 10 topics').default([]),
    postingDays: z
      .array(z.number().int().min(0).max(6))
      .min(1, 'Choose at least one day')
      .max(7)
      .refine((d) => new Set(d).size === d.length, 'Each day once')
      .default([1, 3, 5]),
    postingTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time like 10:00').default('10:00'),
  })

export const profileSchema = fields.superRefine((p, ctx) => {
  const found = findRestricted(p)
  if (found) {
    const message = `${RESTRICTED_MESSAGE} If yours is not one, reword "${found.word}" in ${found.field}.`
    ctx.addIssue({ code: 'custom', path: ['type'], message })
  }
})

export type Profile = z.infer<typeof profileSchema>
export type SaveResult = { ok: true; businessId: string } | { ok: false; errors: Record<string, string> }

function errorsOf(error: z.ZodError): Record<string, string> {
  return Object.fromEntries(error.issues.map((i) => [String(i.path[0] ?? 'form'), i.message]))
}

async function existingBusiness(db: Db, userId: string): Promise<string | null> {
  const [row] = await db.select({ id: memberships.businessId }).from(memberships).where(eq(memberships.userId, userId))
  return row?.id ?? null
}

export async function createBusiness(
  db: Db,
  userId: string,
  input: { profile: unknown; aiConsent: boolean; notRestricted: boolean },
): Promise<SaveResult> {
  const already = await existingBusiness(db, userId)
  if (already) return { ok: true, businessId: already }

  const parsed = profileSchema.safeParse(input.profile)
  const errors = parsed.success ? {} : errorsOf(parsed.error)
  if (!input.aiConsent) errors.aiConsent = 'We need your agreement before we can write posts.'
  if (!input.notRestricted) errors.notRestricted = 'Please confirm this.'
  if (!parsed.success || Object.keys(errors).length > 0) return { ok: false, errors }

  const ctx = { userId, businessId: randomUUID() }
  try {
    await withTenant(db, ctx, async (tx) => {
      await tx.insert(businesses).values({ id: ctx.businessId, ...parsed.data })
      await tx.insert(memberships).values(ctx)
      await tx.insert(locations).values({ businessId: ctx.businessId, name: parsed.data.name })
      await tx.insert(consents).values({ businessId: ctx.businessId, kind: 'ai_processing', version: AI_CONSENT_VERSION })
      await audit(tx, { ...ctx, action: 'consent.granted' })
      await audit(tx, { ...ctx, action: 'business.created' })
    })
  } catch (error) {
    // A double submit: the other request created it first.
    const winner = await existingBusiness(db, userId)
    if (winner) return { ok: true, businessId: winner }
    throw error
  }
  return { ok: true, businessId: ctx.businessId }
}

const scheduleSchema = fields.pick({ tone: true, timezone: true, postingDays: true, postingTime: true })

/** When and how to post. Nothing else about the business changes. */
export async function updateSchedule(db: Db, ctx: TenantContext, input: unknown): Promise<SaveResult> {
  const parsed = scheduleSchema.safeParse(input)
  if (!parsed.success) return { ok: false, errors: errorsOf(parsed.error) }
  await withTenant(db, ctx, async (tx) => {
    await tx.update(businesses).set(parsed.data).where(eq(businesses.id, ctx.businessId))
    await audit(tx, { ...ctx, action: 'profile.updated' })
  })
  return { ok: true, businessId: ctx.businessId }
}

export async function getProfile(db: Db, ctx: TenantContext) {
  const [row] = await withTenant(db, ctx, (tx) => tx.select().from(businesses).where(eq(businesses.id, ctx.businessId)))
  return row ?? null
}
