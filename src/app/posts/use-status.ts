'use client'

import { useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useState, useTransition } from 'react'

/** What a table says after an action, without the page being loaded again. */
export function useStatus(messages: Record<string, string>, writing: boolean) {
  const router = useRouter()
  // A message at the top of the page is newer than a table's own.
  const topMessage = useSearchParams().has('status')
  const [notice, setNotice] = useState('')
  const [busy, start] = useTransition()

  // Only the newest message is shown, whichever table it came from.
  useEffect(() => {
    const another = () => setNotice('')
    window.addEventListener('said', another)
    return () => window.removeEventListener('said', another)
  }, [])

  // While the AI is writing, look again every few seconds.
  useEffect(() => {
    if (!writing) return
    const timer = setInterval(() => router.refresh(), 2500)
    return () => clearInterval(timer)
  }, [writing, router])

  const say = (status: string) => {
    window.dispatchEvent(new Event('said'))
    // Shown together with the refreshed lists, not before them.
    start(() => setNotice(messages[status] ?? ''))
    // An older message at the top of the page would only confuse.
    if (window.location.search) router.replace('/posts', { scroll: false })
  }

  return { notice: topMessage ? '' : notice, say, busy, start }
}
