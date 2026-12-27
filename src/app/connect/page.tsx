import { getDb } from '@/db/client'
import { getEnv, tokenKey } from '@/env'
import { getMeta } from '@/meta'
import { getConnection, pendingPages } from '@/meta/connect'
import { requireBusiness } from '@/web/current-user'
import { Nav } from '../nav'
import { disconnectPage, selectPage } from './actions'

const MESSAGES: Record<string, string> = {
  choose: 'Choose the Page to post to.',
  connected: 'Your Page is connected.',
  connected_no_inbox: 'Your Page is connected, but comments and messages could not be turned on. Connect again to retry.',
  disconnected: 'Disconnected. We deleted the Facebook access we held.',
  cancelled: 'Facebook was not connected.',
  expired: 'That took too long. Please try again.',
  failed: 'Facebook did not accept the connection. Please try again.',
  no_pages: 'We found no Page you can post to. You need permission to create content on the Page.',
  taken: 'That Page is already connected to another account here.',
  unavailable: 'Facebook connection is not set up yet.',
}

export default async function ConnectPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const ctx = await requireBusiness()
  const env = getEnv()
  const configured = getMeta(env) !== null
  const connection = await getConnection(getDb(), ctx)
  const pages = configured ? await pendingPages(getDb(), tokenKey(env), ctx) : []
  const { status } = await searchParams
  return (
    <main>
      <Nav />
      <h1>Facebook Page</h1>
      {status && Object.hasOwn(MESSAGES, status) && <p role="status">{MESSAGES[status]}</p>}
      {env.META_FAKE && <p className="note">Practice mode: a pretend Facebook. Nothing is sent to Facebook.</p>}

      {connection && (
        <section>
          <p>Connected to <strong>{connection.pageName}</strong>.</p>
          {connection.status === 'needs_reconnect' && <p role="alert">Facebook access ended. Connect again to keep posting.</p>}
          <form action={disconnectPage}>
            <button type="submit">Disconnect</button>
          </form>
        </section>
      )}

      {pages.length > 0 && (
        <form action={selectPage}>
          <fieldset>
            <legend>Your Pages</legend>
            {pages.map((p, i) => (
              <p key={p.id}>
                <label>
                  <input type="radio" name="pageId" value={p.id} defaultChecked={i === 0} /> {p.name}
                </label>
              </p>
            ))}
          </fieldset>
          <button type="submit">Use this Page</button>
        </form>
      )}

      {configured ? (
        <form action="/api/meta/start" method="post">
          <p>We ask to see your Pages (including those in your business portfolio), read their posts, and publish posts you approve.{env.META_INBOX && ' We also ask to read comments and messages sent to your Page, and to send the replies you approve.'} We never ask for your Facebook password.</p>
          <button type="submit">{connection ? 'Connect again' : 'Connect Facebook Page'}</button>
        </form>
      ) : (
        <p>{MESSAGES.unavailable}</p>
      )}
    </main>
  )
}
