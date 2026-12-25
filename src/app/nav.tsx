import { getEnv } from '@/env'
import { NavLinks } from './nav-links'
import { signOut } from './signout/actions'

export function Nav() {
  const links: [string, string][] = [
    ['/posts', 'Posts'],
    ...(getEnv().META_INBOX ? [['/inbox', 'Inbox'] as [string, string]] : []),
    ['/connect', 'Facebook Page'],
    ['/settings', 'Business'],
    ['/facts', 'Prices and offers'],
    ['/photos', 'Photos'],
    ['/billing', 'Billing'],
    ['/account', 'Account'],
  ]
  return (
    <nav>
      <span className="brand">FB Autopilot</span>
      <NavLinks links={links} />
      <form action={signOut}>
        <button type="submit">Sign out</button>
      </form>
    </nav>
  )
}
