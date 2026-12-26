/** How far the zone is ahead of UTC at a given moment, in milliseconds. */
function offset(at: Date, timezone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(at)
  const get = (type: string) => Number(parts.find((p) => p.type === type)!.value)
  return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second')) - at.getTime()
}

/** The moment a wall-clock date and time happens in a time zone. */
export function zonedToUtc(date: string, time: string, timezone: string): Date {
  const wall = Date.parse(`${date}T${time}:00Z`)
  const first = wall - offset(new Date(wall), timezone)
  return new Date(wall - offset(new Date(first), timezone))
}

/** The wall-clock time, "HH:MM", of a moment in a time zone. */
export const timeIn = (timezone: string, at: Date) =>
  new Intl.DateTimeFormat('en-US', { timeZone: timezone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' }).format(at)

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
}

export const weekdayOf = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay()

export const mondayOf = (date: string) => addDays(date, -((weekdayOf(date) + 6) % 7))

/**
 * When a post chosen for `date` goes out: at the posting time, or straight away if that has passed today.
 * Null for a day that does not exist or is before today.
 */
export function momentOn(date: string, business: { timezone: string; postingTime: string }, today: string, now: Date): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T12:00:00Z`))) return null
  if (addDays(date, 0) !== date || date < today) return null
  const at = zonedToUtc(date, business.postingTime, business.timezone)
  return at > now ? at : now
}

export type Slot = { key: string; at: Date }

export function slotsBetween(
  business: { timezone: string; postingDays: number[]; postingTime: string },
  from: string,
  days: number,
): Slot[] {
  return Array.from({ length: days }, (_, i) => addDays(from, i))
    .filter((date) => business.postingDays.includes(weekdayOf(date)))
    .map((date) => ({ key: date, at: zonedToUtc(date, business.postingTime, business.timezone) }))
}
