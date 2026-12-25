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
      <span className="brand">PostLantern</span>
      {/* The browser's own popover: Escape and a tap outside close it. Wide screens show it as a plain row. */}
      <button type="button" className="menu-open" popoverTarget="menu" aria-label="Open menu">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16" /></svg>
      </button>
      <div id="menu" className="menu" popover="auto">
        <button type="button" className="menu-close" popoverTarget="menu" popoverTargetAction="hide" aria-label="Close menu">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
        <NavLinks links={links} />
        <form action={signOut}>
          <button type="submit">Sign out</button>
        </form>
      </div>
    </nav>
  )
}
