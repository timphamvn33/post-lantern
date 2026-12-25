/** One dollar amount such as "35", "$ 35" or "$1,200.50". Ranges and words give null. */
export function parsePriceToCents(input: string): number | null {
  const match = /^\$?\s*(\d{1,3}(?:,\d{3})+|\d{1,7})(?:\.(\d{1,2}))?$/.exec(input.trim())
  if (!match) return null
  const dollars = Number(match[1].replaceAll(',', ''))
  if (dollars > 1_000_000) return null
  return dollars * 100 + Number((match[2] ?? '').padEnd(2, '0'))
}

/** Today's date (YYYY-MM-DD) where the business is. */
export function todayIn(timezone: string, now: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
}

/**
 * Whether a post may state the fact today. End dates are inclusive.
 * An event is announced ahead of time and is over after its last day.
 */
export function isActive(
  fact: { kind: string; startsOn: string | null; endsOn: string | null },
  timezone: string,
  now: Date,
): boolean {
  const today = todayIn(timezone, now)
  if (fact.kind === 'event') {
    const last = fact.endsOn ?? fact.startsOn
    return !last || last >= today
  }
  return (!fact.startsOn || fact.startsOn <= today) && (!fact.endsOn || fact.endsOn >= today)
}

export const dollars = (cents: number | null) => (cents === null ? undefined : `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`)
