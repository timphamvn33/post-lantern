import { and, desc, eq } from 'drizzle-orm'
import { z } from 'zod'
import { audit } from '@/db/audit'
import type { Db } from '@/db/client'
import { businesses, facts } from '@/db/schema'
import { withTenant, type TenantContext } from '@/db/tenant'
import { isActive } from './money'

export const FACT_KINDS = ['price', 'discount', 'event', 'hours', 'other'] as const

const day = z.iso.date({ error: 'Enter a real date' }).optional()

export const factSchema = z
  .object({
    kind: z.enum(FACT_KINDS),
    label: z.string().trim().min(1, 'Give it a short name').max(80, 'Use at most 80 characters'),
    detail: z.string().trim().max(500, 'Use at most 500 characters').default(''),
    amountCents: z.number().int().min(0).max(100_000_000).optional(),
    amountOffCents: z.number().int().min(1, 'Enter more than 0').max(100_000_000).optional(),
    percentOff: z.number().int().min(1, 'Use 1 to 100').max(100, 'Use 1 to 100').optional(),
    startsOn: day,
    endsOn: day,
  })
  .superRefine((f, ctx) => {
    const issue = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message })
    if (f.kind === 'price' && f.amountCents === undefined) issue('amountCents', 'Enter the price')
    if (f.kind === 'event' && !f.startsOn) issue('startsOn', 'Enter the event date')
    if (f.kind === 'discount') {
      if (!f.endsOn) issue('endsOn', 'An offer needs an end date')
      if ([f.percentOff, f.amountOffCents, f.amountCents].filter((v) => v !== undefined).length !== 1) {
        issue('percentOff', 'Enter one of: percent off, dollars off, or the offer price')
      }
    } else if (f.amountOffCents !== undefined) {
      issue('amountOffCents', 'Dollars off is only for offers')
    }
    if (f.startsOn && f.endsOn && f.endsOn < f.startsOn) issue('endsOn', 'The end is before the start')
  })

export type AddFactResult = { ok: true; id: string } | { ok: false; errors: Record<string, string> }

export async function addFact(db: Db, ctx: TenantContext, input: unknown): Promise<AddFactResult> {
  const parsed = factSchema.safeParse(input)
  if (!parsed.success) {
    return { ok: false, errors: Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0] ?? 'form'), i.message])) }
  }
  return withTenant(db, ctx, async (tx) => {
    const [row] = await tx
      .insert(facts)
      .values({ ...parsed.data, businessId: ctx.businessId })
      .returning({ id: facts.id })
    await audit(tx, { ...ctx, action: 'fact.added', targetId: row.id })
    return { ok: true, id: row.id }
  })
}

export async function deleteFact(db: Db, ctx: TenantContext, id: string): Promise<void> {
  if (!z.uuid().safeParse(id).success) return
  await withTenant(db, ctx, async (tx) => {
    const removed = await tx
      .delete(facts)
      .where(and(eq(facts.id, id), eq(facts.businessId, ctx.businessId)))
     .returning({ id: facts.id })
    if (removed.length > 0) await audit(tx, { ...ctx, action: 'fact.deleted', targetId: id })
  })
}

export async function listFacts(db: Db, ctx: TenantContext) {
  return withTenant(db, ctx, (tx) => 
    tx.select().from(facts).where(eq(facts.businessId, ctx.businessId)).orderBy(desc(facts.createdAt)),
  )
}

/** The facts a post may state today. */
export async function listActiveFacts(db: Db, ctx: TenantContext, now = new Date()) {
  const [business] = await withTenant(db, ctx, (tx) => 
    tx.select({ timezone: businesses.timezone }).from(businesses).where(eq(businesses.id, ctx.businessId)),
  )
  return (await listFacts(db, ctx)).filter((f) => isActive(f, business.timezone, now))
}
