'use client'

import { useLayoutEffect, useRef, type ReactNode } from 'react'

type Props = {
  /** What the owner's choice is remembered under. */
  name: string
  title: ReactNode
  /** Open until the owner says otherwise. */
  startOpen?: boolean
  /** Must be open now, because the last action spoke about it. */
  show?: boolean
  className?: string
  children: ReactNode
}

/**
 * A part of the page that opens and closes. The page is drawn again after every action, so what the
 * owner chose is remembered for as long as the browser tab is open.
 */
export function Section({ name, title, startOpen = false, show = false, className, children }: Props) {
  const details = useRef<HTMLDetailsElement>(null)
  const key = `section:${name}`

  useLayoutEffect(() => {
    const chosen = window.sessionStorage.getItem(key)
    if (details.current && (show || chosen !== null)) details.current.open = show || chosen === '1'
  }, [key, show])

  return (
    <section>
      <details ref={details} className={className ? `fold ${className}` : 'fold'} open={show || startOpen || undefined}>
        {/* The click comes before the change, so this is the state being left. Only the owner's clicks count. */}
        <summary onClick={() => window.sessionStorage.setItem(key, details.current?.open ? '0' : '1')}>
          <h2>{title}</h2>
        </summary>
        {children}
      </details>
    </section>
  )
}
