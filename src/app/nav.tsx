import Link from 'next/link'
import { getEnv } from '@/env'
import { signOut } from './signout/actions'

export function Nav() {
  const inbox = getEnv().META_INBOX
  return (
    <nav>
      <Link href="/posts">Posts</Link>{' '}
      {inbox && <Link href="/inbox">Inbox</Link>} <Link href="/connect">Facebook Page</Link>{' '}
      <Link href="/settings">Business</Link> <Link href="/facts">Prices and offers</Link>{' '}
      <Link href="/photos">Photos</Link>{' '}
      <Link href="/billing">Billing</Link>{' '}
      <Link href="/account">Account</Link>
      <form action={signOut}>
        <button type="submit">Sign out</button>
      </form>
    </nav>
  )
}
