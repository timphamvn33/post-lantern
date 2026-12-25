import type { Warning } from '@/db/schema'
import { isActive, parsePriceToCents, todayIn } from '@/facts/money'

export type CheckFact = {
  kind: string
  label: string
  detail: string
  amountCents: number | null
  amountOffCents: number | null
  percentOff: number | null
  startsOn: string | null
  endsOn: string | null
}

export type CheckContext = {
  facts: CheckFact[]
  business: { hours: string; about: string }
  timezone: string
  /** When the post is due to appear. Offers are judged on that day. */
  at: Date
}

export const MAX_POST_LENGTH = 2000

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

const normal = (s: string) => s.toLowerCase().replace(/[’]/g, "'").replace(/\s+/g, ' ').trim()

function times(text: string): number[] {
  const found: number[] = []
  for (const m of text.matchAll(/\b(\d{1,2})(?::(\d{2}))?\s?([ap])\.?\s?m\b\.?/g)) {
    found.push(((Number(m[1]) % 12) + (m[3] === 'p' ? 12 : 0)) * 60 + Number(m[2] ?? 0))
  }
  if (/\bnoon\b/.test(text)) found.push(12 * 60)
  if (/\bmidnight\b/.test(text)) found.push(0)
  return found
}

/** "free coffee" is confirmed only if a current fact says "free coffee". */
function freeThings(text: string): string[] {
  const found: string[] = []
  for (const m of text.matchAll(/(?<![-\w])free(?![-\w])(?!\s+to\b)(?:\s+(\w+))?/g)) {
    if (/\bfeel\s+$/.test(text.slice(0, m.index))) continue
    found.push(m[0])
  }
  return found
}

/**
 * Code, not the AI, decides whether a post states something the owner confirmed.
 * `block` holds the post until it is edited. `warn` needs the owner's decision.
 */
export function checkPost(message: string, context: CheckContext): Warning[] {
  const out: Warning[] = []
  const add = (level: Warning['level'], code: string, text: string) => {
    if (!out.some((w) => w.code === code && w.text === text)) out.push({ level, code, text })
  }
  const block = (code: string, text: string) => add('block', code, text)

  const text = normal(message)
  if (!text) block('empty', 'The post has no text.')
  if (message.length > MAX_POST_LENGTH) block('length', `Use at most ${MAX_POST_LENGTH} characters.`)

  const active = context.facts.filter((f) => isActive(f, context.timezone, context.at))
  const factText = normal(active.map((f) => `${f.label}. ${f.detail}`).join('. '))
  const confirmed = normal(`${context.business.hours}. ${context.business.about}. ${factText}`)

  for (const f of context.facts) {
    if (active.includes(f) || f.label.length < 6 || !text.includes(normal(f.label))) continue
    if (!factText.includes(normal(f.label))) block('ended', `"${f.label}" is not running on the day this would appear.`)
  }

  // Money.
  const money = /(?:\$\s?|usd\s?)(\d{1,3}(?:,\d{3})+|\d+)(\.\d{1,2})?|\b(\d+)(\.\d{1,2})?\s?(?:dollars?|bucks)\b/g
  for (const m of text.matchAll(money)) {
    const cents = parsePriceToCents(`${m[1] ?? m[3]}${m[2] ?? m[4] ?? ''}`)
    const off = /^\s*(off|discount)\b/.test(text.slice(m.index + m[0].length)) || /\b(save|off)\s+$/.test(text.slice(0, m.index))
    const ok = cents !== null && active.some((f) => (off ? f.amountOffCents : f.amountCents) === cents)
    if (!ok) block('price', `"${m[0]}" does not match a current price or offer.`)
  }

  // Percentages.
  const percent = (value: number, said: string) => {
    if (!active.some((f) => f.percentOff === value)) block('percent', `"${said}" does not match a current offer.`)
  }
  for (const m of text.matchAll(/(\d+(?:\.\d+)?)\s?(?:%|percent\b)/g)) percent(Number(m[1]), m[0])
  for (const m of text.matchAll(/\bhalf[- ](?:price|off)\b/g)) percent(50, m[0])
  const words = 'one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred'
  for (const m of text.matchAll(new RegExp(`\\b(?:${words})(?:[- ](?:${words}))?\\s+(?:percent|dollars?|bucks)\\b`, 'g'))) {
    block('spelled_number', `Write "${m[0]}" in digits so it can be checked.`)
  }

  // Offers in words.
  for (const phrase of freeThings(text)) {
    if (!factText.includes(phrase)) block('offer', `"${phrase}" is not in a current offer or event.`)
  }
  for (const m of text.matchAll(/\bbogo\b|\bbuy one,? get one\b|\b(?:2|two)[- ]for[- ](?:1|one)\b/g)) {
    if (!factText.includes(m[0])) block('offer', `"${m[0]}" is not in a current offer.`)
  }

  // Dates.
  const factDays = active.flatMap((f) => [f.startsOn, f.endsOn]).filter((d): d is string => d !== null)
  const date = (month: number, day: number, said: string) => {
    const md = `-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    if (!factDays.some((d) => d.endsWith(md))) block('date', `"${said}" is not the date of a current offer or event.`)
  }
  const named = /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b/g
  for (const m of text.matchAll(named)) date(MONTHS.indexOf(m[1].slice(0, 3)) + 1, Number(m[2]), m[0])
  for (const m of text.matchAll(/(?<![\d/])(\d{1,2})\/(\d{1,2})(?:\/\d{2,4})?(?![\d/])/g)) {
    if (Number(m[1]) <= 12 && Number(m[2]) <= 31) date(Number(m[1]), Number(m[2]), m[0])
  }

  // Times.
  const known = new Set(times(confirmed))
  if (times(text).some((t) => !known.has(t))) block('time', 'A time in the post is not in your hours or events.')
  if (/\b24\s?\/\s?7\b/.test(text) && !/\b24\s?\/\s?7\b/.test(confirmed)) block('time', '"24/7" is not in your hours.')

  // Phone numbers and addresses of web sites or email.
  const contact = /\(?\b\d{3}\)?[-. ]\s?\d{3}[-. ]\d{4}\b|\bhttps?:\/\/\S+|\bwww\.\S+|\b[\w.@-]+\.(?:com|net|org|us|biz|shop)\b/g
  for (const m of text.matchAll(contact)) {
    const value = m[0].replace(/[.,!?]+$/, '')
    if (!confirmed.includes(value)) block('contact', `"${value}" is not in your business details.`)
  }

  // Weekdays and "today" can be wrong even when every number is right.
  const factWeekdays = new Set(factDays.map((d) => DAYS[new Date(`${d}T12:00:00Z`).getUTCDay()]))
  for (const day of DAYS) {
    if (!new RegExp(`\\b${day}s?\\b`).test(text) || factWeekdays.has(day) || confirmed.includes(day)) continue
    add('warn', 'weekday', `Check that "${day}" is right.`)
  }
  for (const m of text.matchAll(/\b(today|tonight|tomorrow|this week(?:end)?|next week)\b/g)) {
    add('warn', 'relative_day', `Check "${m[0]}": this appears on ${todayIn(context.timezone, context.at)}.`)
  }
  return out
}

/** The facts a text mentions, so the owner can see what it relies on. */
export function usedFacts<T extends Pick<CheckFact, 'label' | 'amountCents' | 'amountOffCents' | 'percentOff'>>(
  message: string,
  facts: T[],
): T[] {
  const text = normal(message).replaceAll(',', '')
  const money = (cents: number | null) =>
    cents !== null && new RegExp(`\\$\\s?${cents % 100 ? (cents / 100).toFixed(2) : cents / 100}(?![\\d.]\\d)`).test(text)
  return facts.filter(
    (f) =>
      text.includes(normal(f.label)) ||
      money(f.amountCents) ||
      money(f.amountOffCents) ||
      (f.percentOff !== null && new RegExp(`(?<!\\d)${f.percentOff}\\s?(%|percent)`).test(text)),
  )
}
