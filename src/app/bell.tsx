'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import type { Alerts } from '@/inbox/inbox'

const EVERY_MS = 8000

/** New comments and messages, looked for every few seconds while the page is in view. */
export function Bell() {
  const [alerts, setAlerts] = useState<Alerts | null>(null)
  const router = useRouter()
  const path = usePathname()
  const seen = useRef<string | null>(null)

  useEffect(() => {
    let live = true
    const look = async () => {
      if (document.hidden) return
      try {
        const response = await fetch('/api/alerts', { cache: 'no-store' })
        if (!response.ok) return
        const next = (await response.json()) as Alerts
        if (!live) return
        setAlerts(next)
        // The list on screen is out of date. A refresh keeps what is being typed.
        if (seen.current !== null && seen.current !== next.stamp && path === '/inbox') router.refresh()
        seen.current = next.stamp
      } catch {
        // Offline for a moment: the next look will do.
      }
    }
    void look()
    const timer = setInterval(look, EVERY_MS)
    document.addEventListener('visibilitychange', look)
    return () => {
      live = false
      clearInterval(timer)
      document.removeEventListener('visibilitychange', look)
    }
  }, [path, router])

  const count = alerts?.count ?? 0
  useEffect(() => {
    const title = document.title.replace(/^\(\d+\) /, '')
    document.title = count ? `(${count}) ${title}` : title
  }, [count, path])

  const when = (iso: string) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  const close = () => document.getElementById('alerts')?.hidePopover()

  return (
    <>
      <button type="button" className="bell" popoverTarget="alerts" aria-label={`Notifications, ${count} waiting`}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6 9a6 6 0 0 1 12 0c0 6 2 7 2 8H4c0-1 2-2 2-8M10 21h4" />
        </svg>
        {count > 0 && <span className="badge">{count > 99 ? '99+' : count}</span>}
      </button>
      <div id="alerts" className="alerts" popover="auto">
        <h2>Notifications</h2>
        {count === 0 ? (
          <p className="note">Nothing is waiting.</p>
        ) : (
          <ul>
            {alerts!.latest.map((item) => (
              <li key={item.id}>
                <Link href={`/inbox#item-${item.id}`} onClick={close}>
                  <strong>{item.kind === 'comment' ? 'Comment' : 'Message'}{item.who && ` from ${item.who}`}</strong>
                  <span className="excerpt">{item.text}</span>
                  <span className="note">{when(item.at)}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        <Link href="/inbox" onClick={close}>See all comments and messages</Link>
      </div>
    </>
  )
}
