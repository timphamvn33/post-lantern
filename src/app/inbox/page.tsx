import Link from 'next/link'
import { getProfile } from '@/business/profile'
import { getDb } from '@/db/client'
import { getEnv } from '@/env'
import { inboxStatus, listInbox, type InboxItem } from '@/inbox/inbox'
import { listPosts } from '@/posts/posts'
import { requireBusiness } from '@/web/current-user'
import { Nav } from '../nav'
import { checkNow, dismiss, reply, setAutoReply, writeAgain } from './actions'
import { PendingButton } from './pending-button'

const MESSAGES: Record<string, string> = {
  sent: 'Reply sent.',
  dismissed: 'Removed from the list.',
  saved: 'Saved.',
  checked: 'Checked your Page.',
  redrafted: 'Written again. Read it before you send it.',
  slow_down: 'You checked several times just now. Wait a minute.',
  busy: 'Facebook is limiting how often we may look. We will try again in 15 minutes.',
  too_late: 'Facebook allows replies to messages for 24 hours only. Answer from your Page inbox.',
  no_connection: 'Connect your Facebook Page first.',
  failed: 'Facebook did not accept the reply.',
  unknown: 'Facebook did not answer. Check your Page before replying again.',
  not_found: 'Write a reply first. It may also have been answered already.',
}

const DAY = 24 * 3_600_000

/** True once Facebook no longer lets an app answer this message. */
const closed = (item: InboxItem) => item.kind === 'message' && Date.now() - item.receivedAt.getTime() > DAY

export default async function InboxPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const ctx = await requireBusiness()
  const db = getDb()
  const { status } = await searchParams
  const on = getEnv().META_INBOX
  const [profile, connection, items, posts] = await Promise.all([
    getProfile(db, ctx),
    inboxStatus(db, ctx),
    listInbox(db, ctx),
    listPosts(db, ctx, ['PUBLISHED'], true),
  ])
  const open = items.filter((i) => ['new', 'needs_review', 'unknown'].includes(i.status))
  const sent = items.filter((i) => i.status === 'sent').slice(0, 20)
  const words = new Map(posts.map((p) => [p.remotePostId, p.message]))
  const when = new Intl.DateTimeFormat('en-US', {
    timeZone: profile!.timezone, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  })
  const missing = (connection?.problem ?? '').split(',').filter((p) => p === 'comments' || p === 'messages')

  return (
    <main>
      <Nav />
      <h1>Comments and messages</h1>
      {status && Object.hasOwn(MESSAGES, status) && <p role="status">{MESSAGES[status]}</p>}

      {!on ? (
        <section className="panel">
          <p><strong>This is not turned on yet.</strong> To turn it on:</p>
          <ol>
            <li>In your app at developers.facebook.com, add these permissions: pages_read_user_content, pages_manage_engagement, pages_messaging and pages_manage_metadata. If you use a login configuration, add them to it too.</li>
            <li>In your settings file (.env), set META_INBOX=1.</li>
            <li>Stop pnpm dev and start it again.</li>
            <li>Open <Link href="/connect">Facebook Page</Link> and click Connect again.</li>
          </ol>
        </section>
      ) : !connection || connection.status !== 'active' ? (
        <p><Link href="/connect">Connect your Facebook Page</Link> to see its comments and messages here.</p>
      ) : (
        <>
          {missing.length > 0 && (
            <p role="alert">
              Facebook would not let us read your {missing.join(' or ')}. Usually a permission is missing: add it in your Facebook
              app, then <Link href="/connect">connect the Page again</Link>.
            </p>
          )}
          {connection.problem === 'busy' && <p role="alert">{MESSAGES.busy}</p>}
          <form action={checkNow} className="plain">
            <div className="row">
              <span className="note">
                {connection.checkedAt ? `Last checked ${when.format(connection.checkedAt)}.` : 'Not checked yet.'} New ones appear here by themselves.
              </span>
              <PendingButton busy="Checking…" className="quiet">Check now</PendingButton>
            </div>
          </form>
          <form action={setAutoReply} className="plain">
            <p className="note">
              Automatic replies are <strong>{profile!.autoReply ? 'on' : 'off'}</strong>.{' '}
              {profile!.autoReply
                ? 'Simple questions about hours, location, prices and thank-yous are answered without asking, and each reply says it is automated.'
                : 'Nothing is sent until you approve it.'}
            </p>
            <input type="hidden" name="on" value={profile!.autoReply ? 'no' : 'yes'} />
            <button type="submit" className="quiet">{profile!.autoReply ? 'Turn automatic replies off' : 'Turn automatic replies on'}</button>
          </form>
        </>
      )}

      <h2>Waiting for you ({open.length})</h2>
      {open.length === 0 && <p className="note">Nothing is waiting for an answer.</p>}
      <ul className="cards">
        {open.map((item) => (
          <li key={item.id} id={`item-${item.id}`} className="card said">
            <p className="card-head">
              <span className="chip">{item.kind === 'comment' ? 'Comment' : 'Message'}</span>
              <span className="note">{when.format(item.receivedAt)}</span>
            </p>
            {item.postRef && words.get(item.postRef) && <p className="note excerpt">On your post: {words.get(item.postRef)}</p>}
            <blockquote>
              <strong>{item.senderName || 'Someone'}</strong>
              <p>{item.body}</p>
            </blockquote>
            {item.reason && <p className="note">{item.reason}</p>}
            {closed(item) ? (
              <p className="note">
                More than 24 hours old, so Facebook only lets you answer it in your{' '}
                <a href="https://business.facebook.com/latest/inbox" target="_blank" rel="noopener noreferrer">Page inbox</a>.
              </p>
            ) : item.status !== 'unknown' && (
              <form action={reply}>
                <input type="hidden" name="id" value={item.id} />
                <label>Your reply<textarea name="text" rows={3} defaultValue={item.draft} maxLength={2000} key={item.draft} /></label>
                <div className="row">
                  <PendingButton busy="Sending…" formAction={reply}>Approve and send</PendingButton>
                  <PendingButton busy="Writing…" formAction={writeAgain} className="quiet">Write with AI again</PendingButton>
                </div>
              </form>
            )}
            <div className="row">
              {item.kind === 'comment' && (
                <a className="share" href={`https://www.facebook.com/${item.externalId}`} target="_blank" rel="noopener noreferrer">Open on Facebook</a>
              )}
              <form action={dismiss}>
                <input type="hidden" name="id" value={item.id} />
                <button type="submit" className="quiet">Dismiss</button>
              </form>
            </div>
          </li>
        ))}
      </ul>

      {sent.length > 0 && (
        <>
          <h2>Sent</h2>
          <ul className="cards">
            {sent.map((item) => (
              <li key={item.id} className="card">
                <p><strong>{item.senderName || 'Someone'}:</strong> {item.body}</p>
                <p className="note">You: {item.draft}</p>
              </li>
            ))}
          </ul>
        </>
      )}
    </main>
  )
}
