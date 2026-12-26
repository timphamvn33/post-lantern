import { boolean, date, index, integer, jsonb, pgTable, serial, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core'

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
  stoppedAt: time('stopped_at'),
  /** IDs of the holidays the owner wants a post for. */
  holidays: text('holidays').array().notNull().default([]),
  /** The owner chose to have sent plans approved without being asked. */
  autoApprove: boolean('auto_approve').notNull().default(false),
  autoReply: boolean('auto_reply').notNull().default(false),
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
    // Videos share this table, so scheduling, approval and deletion treat both alike.
    kind: text('kind').$type<'photo' | 'video'>().notNull().default('photo'),
    sha256: text('sha256').notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    bytes: integer('bytes').notNull(),
    rightsConfirmedAt: time('rights_confirmed_at').notNull(),
    // Made by the AI for a holiday post, so weekly posts leave it alone.
    generated: boolean('generated').notNull().default(false),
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

export type Warning = { level: 'block' | 'warn'; code: string; text: string }

export const pageConnections = pgTable('page_connections', {
  businessId: businessId().primaryKey(),
  pageId: text('page_id').notNull().unique(),
  pageName: text('page_name').notNull(),
  pageToken: text('page_token').notNull(),
  userToken: text('user_token').notNull(),
  fbUserId: text('fb_user_id').notNull(),
  status: text('status').notNull().default('active'),
  /** When comments and messages were last read, and what Facebook would not give. */
  inboxCheckedAt: time('inbox_checked_at'),
  inboxProblem: text('inbox_problem').notNull().default(''),
  connectedAt: time('connected_at').notNull().defaultNow(),
})

// Held for a few minutes between Facebook's redirect and the owner choosing a Page.
export const connectSessions = pgTable('connect_sessions', {
  businessId: businessId().primaryKey(),
  payload: text('payload').notNull(),
  expiresAt: time('expires_at').notNull(),
})

export const posts = pgTable(
  'posts',
  {
    id: id(),
    businessId: businessId(),
    source: text('source').notNull(),
    weekStart: date('week_start'),
    slotKey: text('slot_key'),
    status: text('status').notNull().default('DRAFT'),
    message: text('message').notNull(),
    // What the owner asked for, so that "write it again" still knows.
    note: text('note'),
    photoId: uuid('photo_id').references(() => photos.id, { onDelete: 'set null' }),
    scheduledAt: time('scheduled_at').notNull(),
    warnings: jsonb('warnings').$type<Warning[]>().notNull().default([]),
    photoFlag: boolean('photo_flag').notNull().default(false),
    approvedAt: time('approved_at'),
    approvedBy: uuid('approved_by'),
    remotePostId: text('remote_post_id'),
    error: text('error'),
    attempts: integer('attempts').notNull().default(0),
    publishingAt: time('publishing_at'),
    /** Set while the AI is writing it, which happens after the owner's save. */
    writingAt: time('writing_at'),
    publishedAt: time('published_at'),
    createdAt: createdAt(),
  },
  (t) => [unique('posts_business_slot').on(t.businessId, t.slotKey), index('posts_due').on(t.status, t.scheduledAt)],
)

// One row per email already sent, so a restarted worker does not send it twice.
export const notices = pgTable(
  'notices',
  { id: id(), businessId: businessId(), kind: text('kind').notNull(), key: text('key').notNull(), at: createdAt() },
  (t) => [unique('notices_once').on(t.businessId, t.kind, t.key)],
)

export const inboxItems = pgTable(
  'inbox_items',
  {
    id: id(),
    businessId: businessId(),
    kind: text('kind').notNull(),
    externalId: text('external_id').notNull().unique(),
    senderId: text('sender_id').notNull(),
    senderName: text('sender_name').notNull().default(''),
    /** The Facebook post a comment is on. */
    postRef: text('post_ref').notNull().default(''),
    body: text('body').notNull(),
    draft: text('draft').notNull().default(''),
    status: text('status').notNull().default('new'),
    reason: text('reason').notNull().default(''),
    receivedAt: time('received_at').notNull(),
    sentAt: time('sent_at'),
  },
  (t) => [index('inbox_status').on(t.status, t.receivedAt)],
)

export const optOuts = pgTable(
  'opt_outs',
  { id: id(), businessId: businessId(), senderId: text('sender_id').notNull() },
  (t) => [unique('opt_outs_once').on(t.businessId, t.senderId)],
)

export const subscriptions = pgTable('subscriptions', {
  businessId: businessId().primaryKey(),
  customerId: text('customer_id').notNull().unique(),
  subscriptionId: text('subscription_id'),
  plan: text('plan'),
  status: text('status').notNull().default('none'),
  periodEnd: time('period_end'),
})

// Proof that a Facebook data deletion request was handled. No personal data.
export const dataDeletions = pgTable('data_deletions', {
  code: text('code').primaryKey(),
  at: createdAt(),
})
