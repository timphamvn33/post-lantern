'use client'

import type { ReactNode } from 'react'
import { useFormStatus } from 'react-dom'

type Props = {
  children: ReactNode
  /** What the button says while its own action runs. */
  busy: string
  formAction?: (form: FormData) => void | Promise<void>
  className?: string
}

/** Locks every button of the form while one of them is at work, and names the one that is. */
export function PendingButton({ children, busy, formAction, className }: Props) {
  const status = useFormStatus()
  const mine = status.pending && (!formAction || status.action === formAction)
  return (
    <button type="submit" formAction={formAction} className={className} disabled={status.pending}>
      {mine ? busy : children}
    </button>
  )
}
