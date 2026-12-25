import { safely } from '@/db/errors'
import { and, asc, desc, eq, inArray, lt } from 'drizzle-orm'
import { z } from 'zod'
import { WriterError, type Writer } from '@/ai/writer'
import { allow } from '@/auth/rate-limit'
import { hasConsent } from '@/business/consent'
import { audit } from '@/db/audit'
import type { Db } from '@/db/client'
import { businesses, facts, inboxItems, optOuts, pageConnections } from '@/db/schema'
import { withTenant, type TenantContext } from '@/db/tenant'
import { dollars, isActive } from '@/facts/money'
import { MetaError, type MetaClient } from '@/meta/client'
import { markNeedsReconnect, pageAccess } from '@/meta/connect'
import { checkText } from '@/posts/posts'

export type InboxItem = typeof inboxItems.$inferSelect
export type InboxDeps = { meta: MetaClient; key: Buffer; writer: Writer | null }
export type SendResult = 'sent' | 'not_found' | 'too_late' | 'no_connection' | 'failed' | 'unknown'

const WINDOW_MS = 24 * 3_600_000
const AUTO_PER_SENDER_PER_DAY = 3
const AI_REPLIES_PER_DAY = 200
/** Questions with a factual answer. Everything else waits for the owner. */
const AUTO_CATEGORIES = ['hours', 'location', 'price', 'thanks']
const OPT_OUT = /^\s*(stop|unsubscribe|opt[ -]?out)\s*[.!]*\s*$/i
export const AUTOMATED_NOTE = '(Automated reply)'

const event = z.object({
  object: z.literal('page'),
  entry: z.array(
    z.object({
      id: z.string(),
      changes: z.array(z.object({ field: z.string(), value: z.record(z.string(), z.unknown()) })).optional(),
      messaging: z.array(z.record(z.string(), z.unknown())).optional(),
    }),
  ),
})
const commentValue = z.object({
  item: z.literal('comment'),
  verb: z.literal('add'),
  comment_id: z.string(),
  message: z.string(),
  from: z.object({ id: z.string() }),
  created_time: z.number().optional(),
})
const messageValue = z.object({
  sender: z.object({ id: z.string() }),
  timestamp: z.number(),
  message: z.object({ mid: z.string(), text: z.string(), is_echo: z.boolean().optional() }),
})

/** Stores what Meta sent. The caller has already verified the signature. */
async function receiveQuery(db: Db, payload: unknown): Promise<void> {
  const parsed = event.safeParse(payload)
  if (!parsed.success) return
  for (const entry of parsed.data.entry) {
    // The webhook names only the Page, so this lookup is how the business is found.
    const [owner] = await db
      .select({ businessId: pageConnections.businessId })
      .from(pageConnections)
      .where(eq(pageConnections.pageId, entry.id))
    if (!owner) continue

    const found: Pick<InboxItem, 'kind' | 'externalId' | 'senderId' | 'body' | 'receivedAt'>[] = []
    for (const change of entry.changes ?? []) {
      const value = commentValue.safeParse(change.value)
      if (change.field !== 'feed' || !value.success || value.data.from.id === entry.id) continue
      const { comment_id, from, message, created_time } = value.data
      const receivedAt = created_time ? new Date(created_time * 1000) : new Date()
      found.push({ kind: 'comment', externalId: comment_id, senderId: from.id, body: message, receivedAt })
    }
    for (const raw of entry.messaging ?? []) {
      const value = messageValue.safeParse(raw)
      if (!value.success || value.data.message.is_echo || value.data.sender.id === entry.id) continue
      const { sender, timestamp, message } = value.data
      found.push({ kind: 'message', externalId: message.mid, senderId: sender.id, body: message.text, receivedAt: new Date(timestamp) })
    }
    if (found.length === 0) continue

    // No user is involved; the restricted role still limits the write to this business.
    const ctx = { userId: '00000000-0000-0000-0000-000000000000', businessId: owner.businessId }
    await withTenant(db, ctx, (tx) =>
      tx
        .insert(inboxItems)
        .values(found.map((f) => ({ ...f, body: f.body.slice(0, 2000), businessId: ctx.businessId })))
        .onConflictDoNothing(),
    )
  }
}
export const receive = safely(receiveQuery)

export async function listInbox(db: Db, ctx: TenantContext): Promise<InboxItem[]> {
  return withTenant(db, ctx, (tx) =>
    tx.select().from(inboxItems).where(eq(inboxItems.businessId, ctx.businessId)).orderBy(desc(inboxItems.receivedAt)).limit(100),
  )
}

const mine = (ctx: TenantContext, id: string) => and(eq(inboxItems.id, id), eq(inboxItems.businessId, ctx.businessId))

async function update(db: Db, ctx: TenantContext, id: string, values: Partial<InboxItem>): Promise<void> {
  await withTenant(db, ctx, (tx) => tx.update(inboxItems).set(values).where(mine(ctx, id)))
}

const windowClosed = (item: InboxItem, now: Date) => item.kind === 'message' && now.getTime() - item.receivedAt.getTime() > WINDOW_MS

/** Claims the item, then sends once. A send is never repeated when its outcome is unknown. */
async function deliver(
  db: Db,
  deps: InboxDeps,
  ctx: TenantContext,
  item: InboxItem,
  text: string,
  from: string[],
  now: Date,
): Promise<SendResult> {
  const page = await pageAccess(db, deps.key, ctx)
  if (!page) return 'no_connection'
  const claimed = await withTenant(db, ctx, (tx) =>
    tx.update(inboxItems).set({ status: 'sending', draft: text, sentAt: now }).where(and(mine(ctx, item.id), inArray(inboxItems.status, from))).returning(),
  )
  if (claimed.length === 0) return 'not_found'
  try {
    if (item.kind === 'comment') await deps.meta.replyToComment(item.externalId, page.token, text)
    else await deps.meta.sendMessage(page.pageId, page.token, item.senderId, text)
  } catch (error) {
    if (!(error instanceof MetaError)) throw error
    if (error.kind === 'unknown') {
      await update(db, ctx, item.id, { status: 'unknown', reason: 'Facebook did not answer. Check your Page before replying again.' })
      return 'unknown'
    }
    if (error.kind === 'auth') await markNeedsReconnect(db, ctx)
    await update(db, ctx, item.id, { status: 'needs_review', reason: 'Facebook did not accept the reply.' })
    return error.kind === 'auth' ? 'no_connection' : 'failed'
  }
  await update(db, ctx, item.id, { status: 'sent', sentAt: now })
  return 'sent'
}

export async function sendReply(
  db: Db,
  deps: InboxDeps,
  ctx: TenantContext,
  id: string,
  text: string,
  now = new Date(),
): Promise<SendResult> {
  if (!z.uuid().safeParse(id).success || !text.trim()) return 'not_found'
  const [item] = await withTenant(db, ctx, (tx) => tx.select().from(inboxItems).where(mine(ctx, id)))
  if (!item) return 'not_found'
  if (windowClosed(item, now)) return 'too_late'
  const result = await deliver(db, deps, ctx, item, text.trim().slice(0, 2000), ['new', 'needs_review'], now)
  if (result === 'sent') await withTenant(db, ctx, (tx) => audit(tx, { ...ctx, action: 'reply.sent', targetId: id }))
  return result
}

export async function dismissItem(db: Db, ctx: TenantContext, id: string): Promise<boolean> {
  if (!z.uuid().safeParse(id).success) return false
  const rows = await withTenant(db, ctx, (tx) =>
    tx
      .update(inboxItems)
      .set({ status: 'dismissed' })
      .where(and(mine(ctx, id), inArray(inboxItems.status, ['new', 'needs_review', 'unknown'])))
      .returning({ id: inboxItems.id }),
  )
  return rows.length > 0
}

async function draftFor(db: Db, deps: InboxDeps, ctx: TenantContext, item: InboxItem, now: Date): Promise<void> {
  const [optedOut] = await withTenant(db, ctx, (tx) =>
    tx.select().from(optOuts).where(and(eq(optOuts.businessId, ctx.businessId), eq(optOuts.senderId, item.senderId))),
  )
  if (OPT_OUT.test(item.body) || optedOut) {
    await withTenant(db, ctx, (tx) => tx.insert(optOuts).values({ businessId: ctx.businessId, senderId: item.senderId }).onConflictDoNothing())
    await update(db, ctx, item.id, { status: 'dismissed', reason: 'This person asked not to get replies.' })
    return
  }

  // Only while it is still new: the owner may have answered it in the meantime.
  const review = async (reason: string, draft = '') => {
    await withTenant(db, ctx, (tx) =>
      tx.update(inboxItems).set({ status: 'needs_review', reason, draft }).where(and(mine(ctx, item.id), eq(inboxItems.status, 'new'))),
    )
  }
  if (!deps.writer || !(await hasConsent(db, ctx, 'ai_processing'))) return review('Write the reply yourself.')
  if (!(await allow(db, `reply:${ctx.businessId}`, AI_REPLIES_PER_DAY, 86_400_000, now))) return review('Daily AI limit reached.')

  const [business] = await withTenant(db, ctx, (tx) => tx.select().from(businesses).where(eq(businesses.id, ctx.businessId)))
  const known = await withTenant(db, ctx, (tx) =>
    tx.select().from(facts).where(eq(facts.businessId, ctx.businessId)).orderBy(asc(facts.createdAt)),
  )
  const given = known
    .filter((f) => isActive(f, business.timezone, now))
    .map((f) => ({
      kind: f.kind, label: f.label, detail: f.detail,
      price: dollars(f.amountCents), dollarsOff: dollars(f.amountOffCents),
      percentOff: f.percentOff ?? undefined, startsOn: f.startsOn ?? undefined, endsOn: f.endsOn ?? undefined,
    }))
  let reply
  try {
    reply = await deps.writer.reply({
      business,
      facts: given,
      kind: item.kind as 'comment' | 'message',
      text: item.body,
    })
  } catch (error) {
    if (!(error instanceof WriterError)) throw error
    return review('The AI could not draft this.')
  }

  const warnings = await checkText(db, ctx, reply.reply, now)
  const safe =
    business.autoReply &&
    !business.stoppedAt &&
    reply.sure &&
    AUTO_CATEGORIES.includes(reply.category) &&
    warnings.length === 0 &&
    // Any number at all must be one the owner wrote.
    numbers(reply.reply).every((n) => numbers(`${business.hours} ${business.description} ${business.services} ${JSON.stringify(given)}`).includes(n)) &&
    !windowClosed(item, now)
  if (!safe) return review(warnings[0]?.text ?? 'Check this reply before it is sent.', reply.reply)
  if (!(await allow(db, `auto:${ctx.businessId}:${item.senderId}`, AUTO_PER_SENDER_PER_DAY, 86_400_000, now))) {
    return review('This person already got several automatic replies today.', reply.reply)
  }
  const sent = await deliver(db, deps, ctx, item, `${reply.reply}\n\n${AUTOMATED_NOTE}`, ['new'], now)
  if (sent === 'no_connection') await review('Reconnect your Page to send replies.', reply.reply)
}

const numbers = (text: string): string[] => text.match(/\d+/g) ?? []

/** Drafts, and where allowed sends, replies for new comments and messages. */
export async function processInbox(db: Db, deps: InboxDeps, ctx: TenantContext, now = new Date()): Promise<void> {
  // A send that never reported back may or may not have gone.
  await withTenant(db, ctx, (tx) =>
    tx
      .update(inboxItems)
      .set({ status: 'unknown', reason: 'The send was interrupted. Check your Page before replying again.' })
      .where(
        and(
          eq(inboxItems.businessId, ctx.businessId),
          eq(inboxItems.status, 'sending'),
          lt(inboxItems.sentAt, new Date(now.getTime() - 10 * 60_000)),
        ),
      ),
  )
  const fresh = await withTenant(db, ctx, (tx) =>
    tx
      .select()
      .from(inboxItems)
      .where(and(eq(inboxItems.businessId, ctx.businessId), eq(inboxItems.status, 'new')))
      .orderBy(asc(inboxItems.receivedAt))
      .limit(20),
  )
  for (const item of fresh) await draftFor(db, deps, ctx, item, now)
}

/** Other people's words are not kept for ever. */
async function purgeInboxQuery(db: Db, now = new Date()): Promise<void> {
  await db.delete(inboxItems).where(lt(inboxItems.receivedAt, new Date(now.getTime() - 90 * 86_400_000)))
}
export const purgeInbox = safely(purgeInboxQuery)
