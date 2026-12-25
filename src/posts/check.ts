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

// Words around "free" that say nothing about price.
const NOT_A_GIFT = /\bfeel free\b|\bfree to\b|\bfree[- ]range\b|\b(?:stress|sugar|gluten|hands|worry|smoke|dairy|cruelty|pain|hassle|toxin|chemical)[- ]free\b|\bfree time\b/g
const FILLER = new Set('a an the is are was be get gets your you our we and or with for on when at in of to this that all any every today it its now just'.split(' '))

/** "free coffee" or "eat free" is confirmed only if the owner wrote those words. */
function unconfirmedFree(text: string, confirmed: string): string[] {
  const found: string[] = []
  const rest = text.replace(NOT_A_GIFT, ' ')
  for (const m of rest.matchAll(/(?<![a-z])free(?![a-z])/g)) {
    const next = /^[- ]+([a-z0-9]+)/.exec(rest.slice(m.index + 4))?.[1]
    const before = rest.slice(0, m.index).trim().split(/[^a-z0-9']+/).filter(Boolean)
    let phrase: string
    if (next && !FILLER.has(next)) {
      phrase = `free ${next}`
    } else {
      // Nothing follows that names the gift, so the words before it must.
      let i = before.length - 1
      while (i > 0 && FILLER.has(before[i])) i--
      phrase = `${before.slice(Math.max(0, i)).join(' ')} free`
    }
    if (!confirmed.includes(phrase.trim())) found.push(phrase.trim())
  }
  return found
}

const WORD_NUMBERS =
  'one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand'

type Clock = { minutes: number; meridiem: boolean }

const at = (hour: number, minute: number, half: string) => ((hour % 12) + (half === 'p' ? 12 : 0)) * 60 + minute

/** Times written in a text. A range such as "9-7" is read as morning to evening. */
function clockTimes(input: string, loose: boolean): Clock[] {
  const found: Clock[] = []
  let text = input.replace(/\b([ap])\.\s?m\.?/g, '$1m')
  const range = /\b(\d{1,2})(?::(\d{2}))?\s?([ap]m)?\s?(?:-|–|to)\s?(\d{1,2})(?::(\d{2}))?\s?([ap]m)?\b/g
  text = text.replace(range, (all, h1, m1, x1, h2, m2, x2, offset: number) => {
    const hoursContext = loose || x1 || x2 || m1 || m2 || /\b(open|hours|from|daily)\s+$/.test(text.slice(0, offset))
    if (!hoursContext || Number(h1) > 12 || Number(h2) > 12 || /^\s?(?:%|percent|dollars?|off|\/)/.test(text.slice(offset + all.length))) return all
    const start = x1 ? x1[0] : Number(h1) >= 6 && Number(h1) < 12 ? 'a' : 'p'
    found.push({ minutes: at(Number(h1), Number(m1 ?? 0), start), meridiem: true })
    found.push({ minutes: at(Number(h2), Number(m2 ?? 0), x2 ? x2[0] : 'p'), meridiem: true })
    return ' '
  })
  text = text.replace(/\b(\d{1,2})(?::(\d{2}))?\s?([ap])m\b/g, (_all, h, m, half) => {
    found.push({ minutes: at(Number(h), Number(m ?? 0), half), meridiem: true })
    return ' '
  })
  for (const m of text.matchAll(/\b(\d{1,2}):(\d{2})\b/g)) found.push({ minutes: at(Number(m[1]), Number(m[2]), 'a'), meridiem: false })
  for (const m of text.matchAll(/\b(?:open (?:until|till|til)|until|till|open at|closes? at|from)\s+(\d{1,2})\b(?![:/%]|\s?(?:percent|dollars?|st\b|nd\b|rd\b|th\b))/g)) {
    if (Number(m[1]) <= 12) found.push({ minutes: at(Number(m[1]), 0, 'a'), meridiem: false })
  }
  if (/\bnoon\b/.test(text)) found.push({ minutes: 12 * 60, meridiem: true })
  if (/\bmidnight\b/.test(text)) found.push({ minutes: 0, meridiem: true })
  return found
}

const digitsOfPhones = (text: string) =>
  [...text.matchAll(/(?:\(\d{3}\)|\b\d{3})[-. ]?\s?\d{3}[-. ]?\d{4}\b|\b\d{3}[-. ]\d{4}\b|\b\d{7,}\b/g)].map((m) => ({ said: m[0], digits: m[0].replace(/\D/g, '') }))

const bareSite = (value: string) => value.replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[.,!?/]+$/, '')

const GENERIC = new Set('offer offers price prices special sale deal event discount new the our'.split(' '))

/** Whether the text names what the fact is about. */
const names = (text: string, label: string) =>
  normal(label).split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !GENERIC.has(w)).some((w) => text.includes(w.slice(0, 5)))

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

  const raw = normal(message)
  if (!raw) block('empty', 'The post has no text.')
  if (message.length > MAX_POST_LENGTH) block('length', `Use at most ${MAX_POST_LENGTH} characters.`)
  // "20-percent" and "25-dollar" are the same claims as "20 percent" and "25 dollar".
  const text = raw.replace(/(\d)-(percent|pct|dollars?|bucks|cents?)\b/g, '$1 $2').replace(/\b([a-z]+)-(percent|dollars?)\b/g, '$1 $2')

  const active = context.facts.filter((f) => isActive(f, context.timezone, context.at))
  const factText = normal(active.map((f) => `${f.label}. ${f.detail}`).join('. '))
  const ownWords = normal(`${context.business.about}. ${factText}`)
  const confirmed = normal(`${context.business.hours}. ${ownWords}`)

  // An offer or event that is not running, mentioned by name.
  const offerTalk = /[$%]|\b(off|sale|offer|deal|discount|special|save)\b/.test(text)
  for (const f of context.facts) {
    const label = normal(f.label)
    if (active.includes(f) || f.kind === 'price' || label.length < 6 || !text.includes(label) || factText.includes(label)) continue
    if (label.includes(' ') || offerTalk) block('ended', `"${f.label}" is not running on the day this would appear.`)
  }

  // Money.
  const matched: CheckFact[] = []
  const money = (cents: number | null, said: string, off: boolean) => {
    const hit = cents === null ? [] : active.filter((f) => (off ? f.amountOffCents : f.amountCents) === cents)
    if (hit.length === 0) block('price', `"${said.trim()}" does not match a current price or offer.`)
    matched.push(...hit)
  }
  const amounts = /(?:\$\s?|usd\s?)(\d{1,3}(?:,\d{3})+|\d+)(\.\d{1,2})?|\b(\d+)(\.\d{1,2})?\s?(?:dollars?|bucks|\$)/g
  for (const m of text.matchAll(amounts)) {
    const after = text.slice(m.index + m[0].length)
    const off = /^\s*(off|discount)\b/.test(after) || /\b(save|off)\s+(up to\s+)?$/.test(text.slice(0, m.index))
    money(parsePriceToCents(`${m[1] ?? m[3]}${m[2] ?? m[4] ?? ''}`), m[0], off)
    const second = /^\s?(?:-|–|to)\s?\$?(\d+)(?![\d:]|\s?[ap]m)/.exec(after)
    if (second) money(parsePriceToCents(second[1]), `${m[0]}${second[0]}`, off)
  }
  for (const m of text.matchAll(/(\d+)\s?(?:¢|cents?\b)/g)) money(Number(m[1]), m[0], false)

  // Percentages and fractions.
  const percent = (value: number, said: string) => {
    const hit = active.filter((f) => f.percentOff === value)
    if (hit.length === 0) block('percent', `"${said}" does not match a current offer.`)
    matched.push(...hit)
  }
  for (const m of text.matchAll(/(\d+(?:\.\d+)?)\s?(?:%|percent\b|pct\b)/g)) percent(Number(m[1]), m[0])
  for (const m of text.matchAll(/\bhalf[- ](?:price|off)\b/g)) percent(50, m[0])
  for (const m of text.matchAll(/\b(?:a |one )?(?:third|quarter|half)\s+off\b|\b[123]\/[234]\s+off\b/g)) {
    if (!/half/.test(m[0]) && !factText.includes(m[0])) block('percent', `"${m[0]}" does not match a current offer.`)
  }
  for (const m of text.matchAll(new RegExp(`\\b(?:${WORD_NUMBERS})(?:[- ](?:${WORD_NUMBERS}))?\\s+(?:percent|dollars?|bucks|cents)\\b`, 'g'))) {
    block('spelled_number', `Write "${m[0]}" in digits so it can be checked.`)
  }

  // Offers in words.
  for (const phrase of unconfirmedFree(text, ownWords)) block('offer', `"${phrase}" is not in a current offer or event.`)
  const gifts = /\bbogo\b|\bbuy (?:one|\d+),? get (?:one|\d+)\b|\b(?:\d+|two|three)[- ]for[- ](?:\d+|one|two)\b|\bfor the price of\b|\bcomplimentary\b|\bon the house\b|\bclearance\b|\bon us\b(?=[.!]|$)/g
  for (const m of text.matchAll(gifts)) {
    if (!ownWords.includes(m[0])) block('offer', `"${m[0]}" is not in a current offer.`)
  }
  if (!active.some((f) => f.kind === 'discount')) {
    for (const m of text.matchAll(/\bsales?\b|\bdiscounts?\b|\bdeals\b|\bspecials\b|\bspecial (?:offer|price)s?\b/g)) {
      if (!ownWords.includes(m[0])) block('offer', `"${m[0]}" is mentioned but no offer is running.`)
    }
  }

  // A right number said about the wrong thing.
  if (matched.length > 0 && !matched.some((f) => names(text, f.label))) {
    add('warn', 'subject', `Check what the price or offer applies to: it is confirmed for "${matched[0].label}".`)
  }

  // Dates.
  const factDays = active.flatMap((f) => [f.startsOn, f.endsOn]).filter((d): d is string => d !== null)
  const dateNames = /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b/g
  const dayFirst = /\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?(january|february|march|april|june|july|august|september|october|november|december)\b/g
  const datesIn = (value: string) => {
    const found: { md: string; said: string }[] = []
    const push = (month: number, day: number, said: string) => {
      if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
        found.push({ md: `${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`, said })
      }
    }
    for (const m of value.matchAll(dateNames)) push(MONTHS.indexOf(m[1].slice(0, 3)) + 1, Number(m[2]), m[0])
    for (const m of value.matchAll(dayFirst)) push(MONTHS.indexOf(m[2].slice(0, 3)) + 1, Number(m[1]), m[0])
    for (const m of value.matchAll(/(?<![\d/])(\d{1,2})\/(\d{1,2})(?:\/\d{2,4})?(?![\d/])(?!\s?(?:off|sleeve|inch|length|cup))/g)) {
      push(Number(m[1]), Number(m[2]), m[0])
    }
    return found
  }
  const writtenDays = new Set(datesIn(confirmed).map((d) => d.md))
  const inAFact = (md: string) =>
    writtenDays.has(md) ||
    factDays.some((d) => d.slice(5) === md) ||
    active.some((f) => f.startsOn && f.endsOn && [f.startsOn.slice(0, 4), f.endsOn.slice(0, 4)].some((y) => `${y}-${md}` >= f.startsOn! && `${y}-${md}` <= f.endsOn!))
  for (const d of datesIn(text)) {
    if (!inAFact(d.md)) block('date', `"${d.said}" is not the date of a current offer or event.`)
  }
  for (const m of text.matchAll(/\bthe (\d{1,2})(?:st|nd|rd|th)\b(?!\s+(?:of\s+)?[a-z]*(?:anniversary|year|time))/g)) {
    const day = String(Number(m[1])).padStart(2, '0')
    if (!factDays.some((d) => d.endsWith(`-${day}`))) block('date', `"${m[0]}" is not the date of a current offer or event.`)
  }

  // Times.
  const known = clockTimes(confirmed, true)
  const agrees = (t: Clock) =>
    known.some((k) => (t.meridiem && k.meridiem ? k.minutes === t.minutes : k.minutes % 720 === t.minutes % 720))
  if (clockTimes(text, false).some((t) => !agrees(t))) block('time', 'A time in the post is not in your hours or events.')
  if (/\b24\s?\/\s?7\b/.test(text) && !/\b24\s?\/\s?7\b/.test(confirmed)) block('time', '"24/7" is not in your hours.')

  // Phone numbers, web sites and email addresses.
  const phones = digitsOfPhones(confirmed).map((p) => p.digits)
  for (const p of digitsOfPhones(text)) {
    if (!phones.some((known) => known.endsWith(p.digits))) block('contact', `"${p.said}" is not in your business details.`)
  }
  const sites = /\bhttps?:\/\/\S+|\bwww\.\S+|\b[\w.@-]+\.(?:com|net|org|us|biz|shop|io|co|app|info|store|online|me|salon|xyz|ly)\b(?:\/\S*)?/g
  for (const m of text.matchAll(sites)) {
    const value = bareSite(m[0])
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
