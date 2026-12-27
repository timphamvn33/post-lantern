'use client'

import { useSyncExternalStore } from 'react'

export type Kept = { period?: number; off?: string[]; allHours?: boolean; picked?: string }

const read = () => sessionStorage.getItem('plan') ?? '{}'
const subscribe = (changed: () => void) => {
  window.addEventListener('plan', changed)
  return () => window.removeEventListener('plan', changed)
}

export const keep = (change: Kept) => {
  sessionStorage.setItem('plan', JSON.stringify({ ...JSON.parse(read()), ...change }))
  window.dispatchEvent(new Event('plan'))
}

/** The page is redrawn after every action, so the owner's choices are kept for the visit. */
export const useKept = () => JSON.parse(useSyncExternalStore(subscribe, read, () => '{}')) as Kept
