import { describe, expect, it } from 'vitest'
import { opensLinkHere } from '@/auth/open-here'

// Opening the link for whoever asked lets them sign in as any address, so every guard matters.
describe('opensLinkHere', () => {
  const practice = { NODE_ENV: 'development', APP_URL: 'http://localhost:3000' } as const

  it('opens the link during local practice with no email provider', () => {
    expect(opensLinkHere(practice, 'localhost:3000')).toBe(true)
    expect(opensLinkHere(practice, '127.0.0.1:3000')).toBe(true)
  })

  it('never does so in a production build', () => {
    expect(opensLinkHere({ ...practice, NODE_ENV: 'production' }, 'localhost:3000')).toBe(false)
  })

  it('never does so for a public address', () => {
    expect(opensLinkHere({ ...practice, APP_URL: 'https://app.example.com' }, 'localhost:3000')).toBe(false)
  })

  it('never does so for a visitor arriving through a tunnel or another computer', () => {
    expect(opensLinkHere(practice, 'abc.ngrok.app')).toBe(false)
    expect(opensLinkHere(practice, '192.168.1.20:3000')).toBe(false)
    expect(opensLinkHere(practice, null)).toBe(false)
    expect(opensLinkHere(practice, 'not a host')).toBe(false)
  })

  it('sends real email instead once a provider is set up', () => {
    expect(opensLinkHere({ ...practice, RESEND_API_KEY: 'key', MAIL_FROM: 'a@example.com' }, 'localhost:3000')).toBe(false)
  })
})
