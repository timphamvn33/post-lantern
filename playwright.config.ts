import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defineConfig } from '@playwright/test'

// Set explicitly so browser tests can never run against your everyday database.
const database = process.env.E2E_DATABASE_URL
if (!database) throw new Error('Set E2E_DATABASE_URL to a throwaway database (see README)')

const APP_URL = 'http://localhost:3100'
process.env.E2E_DATA_DIR ??= join(tmpdir(), `fbap-e2e-${Date.now()}`)

export default defineConfig({
  testDir: 'e2e',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  workers: 1,
  use: { baseURL: APP_URL },
  webServer: {
    command: 'pnpm exec next dev -H 127.0.0.1 -p 3100',
    url: `${APP_URL}/signin`,
    timeout: 120_000,
    reuseExistingServer: false,
    env: { DATABASE_URL: database, APP_URL, DATA_DIR: process.env.E2E_DATA_DIR },
  },
})
