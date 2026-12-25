import { homedir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { parseEnv } from '@/env'

test('rejects a missing DATABASE_URL', () => {
  expect(() => parseEnv({ APP_URL: 'http://localhost:3000' })).toThrow(/DATABASE_URL/)
})

test('requires https APP_URL in production', () => {
  expect(() => parseEnv({ NODE_ENV: 'production', DATABASE_URL: 'postgres://x', APP_URL: 'http://a.example' })).toThrow(/https/)
})

test('keeps data outside the project by default', () => {
  const env = parseEnv({ DATABASE_URL: 'postgres://x', APP_URL: 'http://localhost:3000' })
  expect(env.DATA_DIR).toBe(join(homedir(), '.fb-autopilot', 'data'))
})

describe('optional services', () => {
  const base = { DATABASE_URL: 'postgres://x', APP_URL: 'http://localhost:3000' }
  const live = { DATABASE_URL: 'postgres://x', APP_URL: 'https://app.example.com', NODE_ENV: 'production' }

  test('treats an empty value as not set', () => {
    expect(parseEnv({ ...base, META_APP_ID: '', ANTHROPIC_API_KEY: '' }).META_APP_ID).toBeUndefined()
  })
  test('allows stand-ins on this computer only', () => {
    expect(parseEnv({ ...base, META_FAKE: '1', AI_FAKE: '1' }).META_FAKE).toBe(true)
    expect(() => parseEnv({ ...live, META_FAKE: '1' })).toThrow(/META_FAKE/)
    expect(() => parseEnv({ ...live, AI_FAKE: '1' })).toThrow(/AI_FAKE/)
  })
  test('requires a 32 byte token key when set', () => {
    expect(() => parseEnv({ ...base, TOKEN_KEY: 'short' })).toThrow(/TOKEN_KEY/)
    expect(parseEnv({ ...base, TOKEN_KEY: Buffer.alloc(32, 1).toString('base64') }).TOKEN_KEY).toBeDefined()
  })
  test('will not connect real Facebook without a token key', () => {
    expect(() => parseEnv({ ...base, META_APP_ID: '1', META_APP_SECRET: 's' })).toThrow(/TOKEN_KEY/)
  })
})
