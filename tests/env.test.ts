import { homedir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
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
