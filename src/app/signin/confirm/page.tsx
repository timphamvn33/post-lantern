import { peekLogin } from '@/auth/login'
import { getDb } from '@/db/client'
import { confirmSignIn } from '../actions'
import { SubmitButton } from './submit-button'

// Opening this page does not use the link: email scanners open links too.
export default async function ConfirmPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams
  // Shown so that nobody is signed in to someone else's account without noticing.
  const email = token ? await peekLogin(getDb(), token) : null
  return (
    <main>
      <h1>Finish signing in</h1>
      {email && <p>You are signing in as {email}.</p>}
      <form action={confirmSignIn}>
        <input type="hidden" name="token" value={token ?? ''} />
        <SubmitButton />
      </form>
    </main>
  )
}
