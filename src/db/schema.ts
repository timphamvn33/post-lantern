import { date, integer, pgTable, serial, text, timestamp, unique, uuid, index } from 'drizzle-orm/pg-core'

const id = () => uuid('id').primaryKey().defaultRandom()
const time = (name: string) => timestamp(name, { withTimezone: true })
const createdAt = () => time('created_at').notNull().defaultNow()

// Sign-in data. The restricted application role has no access to these.
export const users = pgTable('users', {
  id: id(),
  email: text('email').notNull().unique(),
  createdAt: createdAt(),
})

export const loginTokens = pgTable('login_tokens', {
  tokenHash: text('token_hash').primaryKey(),
  email: text('email').notNull(),
  expiresAt: time('expires_at').notNull(),
  usedAt: time('used_at'),
})

export const sessions = pgTable('sessions', {
  tokenHash: text('token_hash').primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: time('expires_at').notNull(),
})

export const rateEvents = pgTable(
  'rate_events',
  { id: serial('id').primaryKey(), key: text('key').notNull(), at: time('at').notNull() },
  (t) => [index('rate_events_key_at').on(t.key, t.at)],
)

// Business data. Protected by row-level security (see the hand-written migration).
export const businesses = pgTable('businesses', {
  id: id(),
  name: text('name').notNull(),
  type: text('type').notNull(),
  description: text('description').notNull().default(''),
  services: text('services').notNull().default(''),
  hours: text('hours').notNull().default(''),
  tone: text('tone').notNull().default('friendly'),
  timezone: text('timezone').notNull(),
  topics: text('topics').array().notNull().default([]),
  postingDays: integer('posting_days').array().notNull().default([1, 3, 5]),
  postingTime: text('posting_time').notNull().default('10:00'),
  createdAt: createdAt(),
})

const businessId = () =>
  uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' })

export const memberships = pgTable('memberships', {
  userId: uuid('user_id').notNull().unique().references(() => users.id, { onDelete: 'cascade' }),
  businessId: businessId().unique(),
})

export const locations = pgTable('locations', {
  id: id(),
  businessId: businessId(),
  name: text('name').notNull(),
})

export const consents = pgTable('consents', {
  id: id(),
  businessId: businessId(),
  kind: text('kind').notNull(),
  version: text('version').notNull(),
  grantedAt: time('granted_at').notNull().defaultNow(),
  revokedAt: time('revoked_at'),
})

export const facts = pgTable('facts', {
  id: id(),
  businessId: businessId(),
  kind: text('kind').notNull(),
  label: text('label').notNull(),
  detail: text('detail').notNull().default(''),
  amountCents: integer('amount_cents'),
  amountOffCents: integer('amount_off_cents'),
  percentOff: integer('percent_off'),
  startsOn: date('starts_on'),
  endsOn: date('ends_on'),
  createdAt: createdAt(),
})

export const photos = pgTable(
  'photos',
  {
    id: id(),
    businessId: businessId(),
    storageKey: text('storage_key').notNull(),
    sha256: text('sha256').notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    bytes: integer('bytes').notNull(),
    rightsConfirmedAt: time('rights_confirmed_at').notNull(),
    createdAt: createdAt(),
  },
  (t) => [unique('photos_business_sha').on(t.businessId, t.sha256)],
)

export const auditLogs = pgTable('audit_logs', {
  id: id(),
  businessId: businessId(),
  userId: uuid('user_id').notNull(),
  action: text('action').notNull(),
  targetId: text('target_id'),
  at: time('at').notNull().defaultNow(),
})
