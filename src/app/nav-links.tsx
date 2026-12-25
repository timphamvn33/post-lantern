'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'

export function NavLinks({ links }: { links: [href: string, label: string][] }) {
  const path = usePathname()
  return (
    <div className="tabs">
      {links.map(([href, label]) => (
        <Link key={href} href={href} aria-current={path === href ? 'page' : undefined}>{label}</Link>
      ))}
    </div>
  )
}
