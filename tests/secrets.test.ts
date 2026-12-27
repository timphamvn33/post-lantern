import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { open, seal } from '@/crypto/secrets'

const key = randomBytes(32)

describe('secrets', () => {
  it('returns what was sealed, and never stores it readably', () => {
    const sealed = seal('page-token-123', 'business-a', key)
    expect(sealed).not.toContain('page-token-123')
    expect(sealed.startsWith('v1.')).toBe(true)
    expect(open(sealed, 'business-a', key)).toBe('page-token-123')
  })
  it('gives a different result each time', () => {
    expect(seal('x', 'a', key)).not.toBe(seal('x', 'a', key))
  })
  it('refuses a value copied to another business', () => {
    expect(() => open(seal('t', 'business-a', key), 'business-b', key)).toThrow()
  })
  it('refuses a changed value and a wrong key', () => {
    const sealed = seal('token', 'a', key)
    const parts = sealed.split('.')
    parts[3] = Buffer.from('other').toString('base64url')
    expect(() => open(parts.join('.'), 'a', key)).toThrow()
    expect(() => open(sealed, 'a', randomBytes(32))).toThrow()
    expect(() => open('nonsense', 'a', key)).toThrow()
  })
})
