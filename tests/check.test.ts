import { describe, expect, test } from 'vitest'
import { checkPost, type CheckFact } from '@/posts/check'

// Thursday 2026-12-24, noon in New York.
const at = new Date('2026-12-24T17:00:00Z')
const fact = (f: Partial<CheckFact> & { kind: string; label: string }): CheckFact => ({
  detail: '', amountCents: null, amountOffCents: null, percentOff: null, startsOn: null, endsOn: null, ...f,
})
const facts = [
  fact({ kind: 'price', label: 'Gel manicure', amountCents: 3500 }),
  fact({ kind: 'discount', label: 'Winter offer', percentOff: 10, endsOn: '2027-01-31' }),
  fact({ kind: 'discount', label: 'Loyalty', amountOffCents: 500, endsOn: '2027-01-31' }),
  fact({ kind: 'discount', label: 'Summer splash', percentOff: 40, endsOn: '2026-08-31' }),
  fact({ kind: 'event', label: 'Open house', startsOn: '2027-01-09', detail: 'Free coffee from 2pm' }),
]
const business = { hours: 'Mon to Sat 9am to 7pm', about: 'Call (555) 123-4567 or see rosenails.com' }

const check = (message: string) => checkPost(message, { facts, business, timezone: 'America/New_York', at })
const blocks = (message: string) => check(message).filter((w) => w.level === 'block').map((w) => w.code)
const warns = (message: string) => check(message).filter((w) => w.level === 'warn').map((w) => w.code)

describe('confirmed claims pass', () => {
  test.each([
    'Gel manicures are $35.',
    'Enjoy 10% off with our winter offer.',
    'Loyal guests get $5 off.',
    'Join our open house on January 9 at 2pm, with free coffee.',
    'We are open from 9 a.m. to 7 p.m.',
    'Join us 1/9!',
    'Feel free to drop in. Our gluten-free snacks are lovely.',
    'Call (555) 123-4567 or visit rosenails.com.',
    'Fresh color for the new season.',
  ])('%s', (message) => expect(check(message)).toEqual([]))
})

describe('unconfirmed claims are held', () => {
  test.each([
    ['Gel manicures are $30.', 'price'],
    ['Only 25 dollars!', 'price'],
    ['Take $35 off today.', 'price'],
    ['Save $7 on any set.', 'price'],
    ['Get 20% off.', 'percent'],
    ['Twenty percent off this week.', 'spelled_number'],
    ['Half price pedicures!', 'percent'],
    ['40% off right now', 'percent'],
    ['Buy one get one on polish.', 'offer'],
    ['A free pedicure with every set.', 'offer'],
    ['Do not miss our Summer Splash.', 'ended'],
    ['Come on February 3.', 'date'],
    ['See you 2/14.', 'date'],
    ['Open until 9pm.', 'time'],
    ['We are open 24/7.', 'time'],
    ['Call 555-999-0000.', 'contact'],
    ['Book at totally-other.com', 'contact'],
  ])('%s', (message, code) => expect(blocks(message)).toContain(code))

  test('a free thing is not covered by free coffee', () => {
    expect(blocks('A free manicure for everyone.')).toContain('offer')
  })
  test('an offer is judged on the day it publishes', () => {
    const later = checkPost('Enjoy 10% off.', { facts, business, timezone: 'America/New_York', at: new Date('2027-02-01T17:00:00Z') })
    expect(later.map((w) => w.code)).toContain('percent')
  })
  test('empty and overlong text', () => {
    expect(blocks('  ')).toContain('empty')
    expect(blocks('a'.repeat(2001))).toContain('length')
  })
})

describe('things the owner should look at', () => {
  test.each([
    ['Stop by today!', 'relative_day'],
    ['See you this weekend.', 'relative_day'],
    ['Join us Tuesday.', 'weekday'],
  ])('%s', (message, code) => expect(warns(message)).toContain(code))
  test('the weekday of a confirmed event is fine', () => {
    expect(warns('Open house Saturday.')).toEqual([])
  })
})
