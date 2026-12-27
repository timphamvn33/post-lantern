'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useFormStatus } from 'react-dom'

type Props = {
  children: ReactNode
  /** Name of the checkbox that decides whether the AI is asked. Leave out if it always is. */
  checkbox?: string
  /** For a form that posts to an address rather than to a server action. */
  plain?: boolean
  className?: string
}

/** A submit button that locks while its form is being handled, and shows that the AI is writing. */
export function AiSubmit({ children, checkbox, plain, className }: Props) {
  const action = useFormStatus()
  const button = useRef<HTMLButtonElement>(null)
  const [sent, setSent] = useState(false)
  const [ai, setAi] = useState(true)

  useEffect(() => {
    const form = button.current?.form
    if (!form) return
    const submitted = () => {
      const box = checkbox ? form.elements.namedItem(checkbox) : null
      setAi(!checkbox || (box instanceof HTMLInputElement && box.checked))
      if (plain) setSent(true)
    }
    // Coming back with the Back button can restore the page as it was left.
    const restored = () => setSent(false)
    form.addEventListener('submit', submitted)
    window.addEventListener('pageshow', restored)
    return () => {
      form.removeEventListener('submit', submitted)
      window.removeEventListener('pageshow', restored)
    }
  }, [checkbox, plain])

  const busy = plain ? sent : action.pending
  return (
    <>
      <button ref={button} type="submit" className={className} disabled={busy}>{children}</button>
      {busy && <Working ai={ai} />}
    </>
  )
}

function Working({ ai }: { ai: boolean }) {
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => setSeconds((s) => s + 1), 1000)
    return () => clearInterval(timer)
  }, [])

  return (
    <div className="working">
      <p aria-live="polite">{ai ? 'Writing your post…' : 'Saving…'}</p>
      {ai && (
        <>
          <div className="skeleton" aria-hidden="true"><span /><span /><span /></div>
          <p className="note">{seconds} s. This can take up to a minute. Please keep this page open.</p>
        </>
      )}
    </div>
  )
}
