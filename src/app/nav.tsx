import { Bell } from './bell'
import { NavLinks } from './nav-links'
import { signOut } from './signout/actions'

const LINKS: [href: string, label: string][] = [
  ['/posts', 'Posts planned'],
  ['/inbox', 'Comments/Messages'],
  ['/connect', 'Facebook Page'],
  ['/billing', 'Billing'],
  ['/account', 'Account'],
]

/** A column on the left of a wide screen; a top bar with a menu on a narrow one. */
export function Nav() {
  return (
    <nav>
      <span className="brand">PostLantern</span>
      <Bell />
      {/* The browser's own popover: Escape and a tap outside close it. Wide screens show it as a column. */}
      <button type="button" className="menu-open" popoverTarget="menu" aria-label="Open menu">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16" /></svg>
      </button>
      <div id="menu" className="menu" popover="auto">
        <button type="button" className="menu-close" popoverTarget="menu" popoverTargetAction="hide" aria-label="Close menu">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
        <NavLinks links={LINKS} />
        <form action={signOut}>
          <button type="submit">Sign out</button>
        </form>
      </div>
    </nav>
  )
}
