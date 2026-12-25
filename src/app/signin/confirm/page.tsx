import { confirmSignIn } from '../actions'

// Opening this page does not use the link: email scanners open links too.
export default async function ConfirmPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams
  return (
    <main>
      <h1>Finish signing in</h1>
      <form action={confirmSignIn}>
        <input type="hidden" name="token" value={token ?? ''} />
        <button type="submit">Sign in</button>
      </form>
    </main>
  )
}
