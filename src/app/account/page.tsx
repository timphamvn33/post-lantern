import Link from 'next/link'
import { AI_CONSENT_TEXT, hasConsent } from '@/business/consent'
import { getDb } from '@/db/client'
import { requireBusiness } from '@/web/current-user'
import { Nav } from '../nav'
import { changeConsent, removeAccount, signOutAll } from './actions'

const MESSAGES: Record<string, string> = {
  saved: 'Saved.',
  confirm: 'Type DELETE in capital letters to delete your account.',
  billing: 'We could not cancel your subscription, so nothing was deleted. Cancel it under Billing first.',
}

export default async function AccountPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const consent = await hasConsent(getDb(), await requireBusiness(), 'ai_processing')
  const { status } = await searchParams
  return (
    <main>
      <Nav />
      <h1>Account and privacy</h1>
      {status && Object.hasOwn(MESSAGES, status) && <p role="status">{MESSAGES[status]}</p>}
      <div className="panels">
      <section>
        <h2>AI writing</h2>
        <p>{AI_CONSENT_TEXT}</p>
        <p>{consent ? 'You have agreed.' : 'You have not agreed, so nothing is sent to the AI.'}</p>
        <form action={changeConsent}>
          <input type="hidden" name="agree" value={consent ? 'no' : 'yes'} />
          <button type="submit">{consent ? 'Withdraw agreement' : 'I agree'}</button>
        </form>
      </section>
      <section>
        <h2>Signed-in devices</h2>
        <form action={signOutAll}><button type="submit">Sign out everywhere</button></form>
      </section>
      <section>
        <h2>Delete account</h2>
        <p>This deletes your business, photos, offers and drafts, and our access to your Page. It cannot be undone. Posts already on Facebook stay there.</p>
        <form action={removeAccount}>
          <label>Type DELETE to confirm <input name="confirm" autoComplete="off" /></label>
          <button type="submit">Delete my account</button>
        </form>
      </section>
      </div>
      <p><Link href="/privacy">Privacy policy</Link> <Link href="/terms">Terms</Link></p>
    </main>
  )
}
