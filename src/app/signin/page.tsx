import { sendLink } from './actions'

const MESSAGES: Record<string, string> = {
  sent: 'Check your email for a sign-in link.',
  invalid_email: 'Enter a valid email address.',
  rate_limited: 'Too many attempts. Wait a while, up to an hour, and try again.',
  deleted: 'Your account and its data are deleted.',
  bad_link: 'That link has expired or was already used. Ask for a new one.',
}

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const { status } = await searchParams
  return (
    <main className="narrow">
      <p className="kicker">FB Autopilot</p>
      <h1>Sign in</h1>
      {status && Object.hasOwn(MESSAGES, status) && <p role="status">{MESSAGES[status]}</p>}
      <form action={sendLink}>
        <label htmlFor="email">Email</label>{' '}
        <input id="email" name="email" type="email" autoComplete="email" required />{' '}
        <button type="submit">Email me a link</button>
      </form>
      <p><a href="/privacy">Privacy policy</a> <a href="/terms">Terms</a></p>
    </main>
  )
}
