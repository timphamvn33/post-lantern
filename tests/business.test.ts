import { randomUUID } from 'node:crypto'
import { beforeEach, expect, test } from 'vitest'
import { hasConsent } from '@/business/consent'
import { isRestricted } from '@/business/eligibility'
import { createBusiness, getProfile, updateSchedule } from '@/business/profile'
import type { Db } from '@/db/client'
import { auditLogs, businesses, consents, locations, users } from '@/db/schema'
import { createTestDb } from '../test/helpers/db'

let db: Db
let userId: string

beforeEach(async () => {
  db = await createTestDb()
  userId = randomUUID()
  await db.insert(users).values({ id: userId, email: 'o@x.com' })
})

const profile = { name: 'Rose Nails', type: 'salon', timezone: 'America/Chicago' }
const create = (over: Record<string, unknown> = {}, flags = {}) =>
  createBusiness(db, userId, { profile: { ...profile, ...over }, aiConsent: true, notRestricted: true, ...flags })

async function created() {
  const result = await create()
  if (!result.ok) throw new Error(JSON.stringify(result.errors))
  return { userId, businessId: result.businessId }
}

test('no consent, no business', async () => {
  const result = await create({}, { aiConsent: false })
  expect(result).toMatchObject({ ok: false, errors: { aiConsent: expect.any(String) } })
  expect(await db.select().from(businesses)).toHaveLength(0)
})

test('the restricted-trades confirmation is required', async () => {
  expect(await create({}, { notRestricted: false })).toMatchObject({ ok: false, errors: { notRestricted: expect.any(String) } })
})

test.each([{ name: 'Downtown Dispensary' }, { description: 'We are a family pharmacy' }, { services: 'payday loans' }])(
  'restricted trades are refused: %o',
  async (over) => {
    expect(await create(over)).toMatchObject({ ok: false, errors: { type: expect.any(String) } })
  },
)

test('a restaurant that mentions a full bar is accepted', async () => {
  expect(await create({ name: 'Pho House', type: 'restaurant', description: 'Family restaurant with a full bar' })).toMatchObject({ ok: true })
})

test('"loan" does not match "Sloane Nails"', () => {
  expect(isRestricted('Sloane Nails')).toBe(false)
  expect(isRestricted('Quick LOANS today')).toBe(true)
})

test('defaults are Monday, Wednesday, Friday at 10:00', async () => {
  const ctx = await created()
  expect(await getProfile(db, ctx)).toMatchObject({ postingDays: [1, 3, 5], postingTime: '10:00', tone: 'friendly' })
})

test('a time zone outside the United States is refused', async () => {
  expect(await create({ timezone: 'Europe/Paris' })).toMatchObject({ ok: false, errors: { timezone: expect.any(String) } })
})

test('creating twice returns the same business', async () => {
  const [first, second] = await Promise.all([create(), create()])
  const third = await create()
  expect(first.ok && second.ok && third.ok).toBe(true)
  expect(new Set([first, second, third].map((r) => r.ok && r.businessId)).size).toBe(1)
  expect(await db.select().from(businesses)).toHaveLength(1)
})

test('consent, location and audit rows are written with the business', async () => {
  const ctx = await created()
  expect(await hasConsent(db, ctx, 'ai_processing')).toBe(true)
  expect((await db.select().from(consents))[0].version).toBe('2026-12-25')
  expect(await db.select().from(locations)).toHaveLength(1)
  expect((await db.select().from(auditLogs)).map((a) => a.action)).toContain('business.created')
})

test('profile can be updated, but not into a restricted trade', async () => {
  const ctx = await created()
  const schedule = { tone: 'playful', timezone: 'America/Denver', postingDays: [2, 4], postingTime: '14:30' }
  // Only the schedule changes, whatever else is sent along.
  expect(await updateSchedule(db, ctx, { ...schedule, name: 'Other name' })).toMatchObject({ ok: true })
  expect(await getProfile(db, ctx)).toMatchObject({ ...schedule, name: 'Rose Nails' })
  expect(await updateSchedule(db, ctx, { ...schedule, postingDays: [] })).toMatchObject({ ok: false })
})

test.each([
  { description: 'Collision repair, we work with all insurance companies' },
  { services: 'Medical-grade facials' },
  { description: 'Loan cars while we fix yours' },
  { services: 'All our lotions are free of CBD' },
])('an ordinary business is not refused: %o', async (over) => {
  expect(await create(over)).toMatchObject({ ok: true })
})

test('a refusal names the word and where it is', async () => {
  const result = await create({ services: 'payday loans' })
  expect(result.ok === false && result.errors.type).toContain('"payday loans" in Services')
})
