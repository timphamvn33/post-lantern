import { notFound } from 'next/navigation'
import { getProfile } from '@/business/profile'
import { getDb } from '@/db/client'
import { getEnv } from '@/env'
import { listInbox } from '@/inbox/inbox'
import { requireBusiness } from '@/web/current-user'
import { Nav } from '../nav'
import { dismiss, reply, setAutoReply } from './actions'

const MESSAGES: Record<string, string> = {
  sent: 'Reply sent.',
  dismissed: 'Removed from the list.',
  saved: 'Saved.',
  too_late: 'Facebook allows replies to messages for 24 hours only. Answer from your Page inbox.',
  no_connection: 'Connect your Facebook Page first.',
  failed: 'Facebook did not accept the reply.',
  unknown: 'Facebook did not answer. Check your Page before replying again.',
  not_found: 'Write a reply first. It may also have been answered already.',
}

export default async function InboxPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  if (!getEnv().META_INBOX) notFound()
  const ctx = await requireBusiness()
  const [profile, items] = await Promise.all([getProfile(getDb(), ctx), listInbox(getDb(), ctx)])
  const { status } = await searchParams
  const open = items.filter((i) => ['new', 'needs_review', 'unknown'].includes(i.status))
  const sent = items.filter((i) => i.status === 'sent').slice(0, 20)
  return (
    <main>
      <Nav />
      <h1>Comments and messages</h1>
      {status && Object.hasOwn(MESSAGES, status) && <p role="status">{MESSAGES[status]}</p>}
      <form action={setAutoReply}>
        <p>
          Automatic replies are <strong>{profile!.autoReply ? 'on' : 'off'}</strong>. When on, only simple questions about hours,
          location, prices and thank-yous are answered, and each reply says it is automated.
        </p>
        <input type="hidden" name="on" value={profile!.autoReply ? 'no' : 'yes'} />
        <button type="submit">{profile!.autoReply ? 'Turn automatic replies off' : 'Turn automatic replies on'}</button>
      </form>

      <h2>Waiting for you ({open.length})</h2>
      <ul className="cards">
        {open.map((item) => (
          <li key={item.id} className="card">
            <p><strong>{item.kind === 'comment' ? 'Comment' : 'Message'}</strong>: {item.body}</p>
            {item.reason && <p className="note">{item.reason}</p>}
            {item.status !== 'unknown' && (
              <form action={reply}>
                <input type="hidden" name="id" value={item.id} />
                <label>Your reply<textarea name="text" rows={3} defaultValue={item.draft} maxLength={2000} key={item.draft} /></label>
                <button type="submit">Send reply</button>
              </form>
            )}
            <form action={dismiss}>
              <input type="hidden" name="id" value={item.id} />
              <button type="submit" className="quiet">Dismiss</button>
            </form>
          </li>
        ))}
      </ul>

      {sent.length > 0 && (
        <>
          <h2>Sent</h2>
          <ul className="cards">
            {sent.map((item) => (
              <li key={item.id} className="card">
                <p>{item.body}</p>
                <p className="note">{item.draft}</p>
              </li>
            ))}
          </ul>
        </>
      )}
    </main>
  )
}
