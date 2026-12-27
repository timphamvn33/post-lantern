'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import type { MouseEvent } from 'react'

export function NavLinks({ links }: { links: [href: string, label: string][] }) {
  const path = usePathname()
  // Close the menu panel on a choice, even of the page already open. On wide screens nothing is open.
  const close = (e: MouseEvent<HTMLElement>) => {
    const menu = e.currentTarget.closest<HTMLElement>('[popover]')
    if (menu?.matches(':popover-open')) menu.hidePopover()
  }
  return (
    <div className="tabs">
      {links.map(([href, label]) => (
        <Link key={href} href={href} onClick={close} aria-current={path === href ? 'page' : undefined}>{label}</Link>
      ))}
    </div>
  )
}
