import { randomUUID } from 'node:crypto'
import { beforeEach, expect, test } from 'vitest'
import { createBusiness } from '@/business/profile'
import type { Db } from '@/db/client'
import { auditLogs, facts, users } from '@/db/schema'
import type { TenantContext } from '@/db/tenant'
import { addFact, deleteFact, listActiveFacts, listFacts } from '@/facts/facts'
import { isActive, parsePriceToCents, todayIn } from '@/facts/money'
import { createTestDb } from '../test/helpers/db'

let db: Db
let a: TenantContext
let b: TenantContext
const NOW = new Date('2026-12-24T17:00:00Z')

async function business(email: string): Promise<TenantContext> {
  const userId = randomUUID()
  await db.insert(users).values({ id: userId, email })
  const result = await createBusiness(db, userId, {
    profile: { name: 'Rose Nails', type: 'salon', timezone: 'America/New_York' },
    aiConsent: true,
    notRestricted: true,
  })
  if (!result.ok) throw new Error('setup failed')
  return { userId, businessId: result.businessId }
}

beforeEach(async () => {
  db = await createTestDb()
  a = await business('a@x.com')
  b = await business('b@x.com')
})

test.each([['35', 3500], ['$35', 3500], ['$ 35', 3500], [' 35.5 ', 3550], ['$1,200.50', 120050]])('parses %s', (s, cents) => {
  expect(parsePriceToCents(s)).toBe(cents)
})

test.each(['35-40', 'free', '', '-5', '3.999', '1,20', '99999999'])('rejects %j', (s) => {
  expect(parsePriceToCents(s)).toBeNull()
})

test('today follows the business time zone', () => {
  expect(todayIn('America/New_York', new Date('2027-01-01T03:00:00Z'))).toBe('2026-12-31')
})

test('offer ending today is active late evening in New York', () => {
  const offer = { kind: 'discount', startsOn: null, endsOn: '2026-12-31' }
  expect(isActive(offer, 'America/New_York', new Date('2027-01-01T03:00:00Z'))).toBe(true)
  expect(isActive(offer, 'America/New_York', new Date('2027-01-01T05:00:00Z'))).toBe(false)
})

test('an offer is not active before it starts', () => {
  expect(isActive({ kind: 'discount', startsOn: '2026-12-25', endsOn: null }, 'America/New_York', NOW)).toBe(false)
})

test.each([
  [{ kind: 'discount', label: '10% off', percentOff: 10 }, 'endsOn'],
  [{ kind: 'discount', label: 'x', endsOn: '2026-12-31' }, 'percentOff'],
  [{ kind: 'discount', label: 'x', endsOn: '2026-12-31', percentOff: 10, amountCents: 500 }, 'percentOff'],
  [{ kind: 'discount', label: 'x', endsOn: '2026-12-31', percentOff: 101 }, 'percentOff'],
  [{ kind: 'price', label: 'Gel manicure' }, 'amountCents'],
  [{ kind: 'event', label: 'Open day' }, 'startsOn'],
  [{ kind: 'event', label: 'x', startsOn: '2027-02-02', endsOn: '2027-02-01' }, 'endsOn'],
  [{ kind: 'event', label: 'x', startsOn: '2027-02-30' }, 'startsOn'],
])('refuses %o', async (input, field) => {
  const result = await addFact(db, a, input)
  expect(result).toMatchObject({ ok: false, errors: { [field]: expect.any(String) } })
  expect(await db.select().from(facts)).toHaveLength(0)
})

test('only current and upcoming-today facts are active; all are listed', async () => {
  await addFact(db, a, { kind: 'price', label: 'Gel manicure', amountCents: 3500 })
  await addFact(db, a, { kind: 'discount', label: 'Old', percentOff: 10, endsOn: '2026-12-01' })
  expect((await listActiveFacts(db, a, NOW)).map((f) => f.label)).toEqual(['Gel manicure'])
  expect(await listFacts(db, a)).toHaveLength(2)
})

test('deleting with another business changes nothing', async () => {
  const added = await addFact(db, a, { kind: 'other', label: 'Walk-ins welcome' })
  if (!added.ok) throw new Error('add failed')
  await deleteFact(db, b, added.id)
  expect(await listFacts(db, a)).toHaveLength(1)
  expect(await listFacts(db, b)).toHaveLength(0)
  await deleteFact(db, a, added.id)
  expect(await listFacts(db, a)).toHaveLength(0)
  expect((await db.select().from(auditLogs)).map((l) => l.action)).toEqual(
    expect.arrayContaining(['fact.added', 'fact.deleted']),
  )
})

test('a delete that removes nothing is not logged, and a junk id is ignored', async () => {
  await deleteFact(db, a, randomUUID())
  await deleteFact(db, a, 'not-an-id')
  expect((await db.select().from(auditLogs)).map((l) => l.action)).not.toContain('fact.deleted')
})

test.each([
  ['before the day', '2027-01-03T17:00:00Z', true],
  ['on the day', '2027-01-10T17:00:00Z', true],
  ['the day after', '2027-01-11T17:00:00Z', false],
])('an event can be announced %s', (_when, now, expected) => {
  const event = { kind: 'event', startsOn: '2027-01-10', endsOn: null }
  expect(isActive(event, 'America/New_York', new Date(now))).toBe(expected)
})

test('an offer can be dollars off, kept apart from a price', async () => {
  expect(await addFact(db, a, { kind: 'discount', label: 'Manicure', amountOffCents: 1000, endsOn: '2027-01-31' })).toMatchObject({ ok: true })
  expect((await listFacts(db, a))[0]).toMatchObject({ amountOffCents: 1000, amountCents: null })
})

test.each([
  [{ kind: 'discount', label: 'x', endsOn: '2027-01-31', amountOffCents: 500, percentOff: 10 }, 'percentOff'],
  [{ kind: 'discount', label: 'x', endsOn: '2027-01-31', amountOffCents: 500, amountCents: 500 }, 'percentOff'],
  [{ kind: 'price', label: 'x', amountCents: 500, amountOffCents: 100 }, 'amountOffCents'],
  [{ kind: 'discount', label: 'x', endsOn: '2027-01-31', amountOffCents: 0 }, 'amountOffCents'],
])('refuses a confusing amount %o', async (input, field) => {
  expect(await addFact(db, a, input)).toMatchObject({ ok: false, errors: { [field]: expect.any(String) } })
})
