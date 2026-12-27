import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defineConfig } from '@playwright/test'

// Set explicitly so browser tests can never run against your everyday database.
const database = process.env.E2E_DATABASE_URL
if (!database) throw new Error('Set E2E_DATABASE_URL to a throwaway database (see README)')

const APP_URL = 'http://localhost:3100'
process.env.E2E_DATA_DIR ??= join(tmpdir(), `fbap-e2e-${Date.now()}`)

// Every setting is given here, and blank where unused, so your own .env file can never
// send a test to Facebook, the AI, the email provider or Stripe.
const app = {
  DATABASE_URL: database,
  APP_URL,
  DATA_DIR: process.env.E2E_DATA_DIR,
  META_FAKE: '1',
  AI_FAKE: '1',
  META_INBOX: '1',
  META_APP_SECRET: 'e2e-app-secret',
  META_APP_ID: '',
  META_CONFIG_ID: '',
  META_WEBHOOK_VERIFY_TOKEN: 'e2e-verify',
  TOKEN_KEY: '',
  ANTHROPIC_API_KEY: '',
  RESEND_API_KEY: '',
  MAIL_FROM: '',
  STRIPE_SECRET_KEY: '',
  STRIPE_WEBHOOK_SECRET: '',
  STRIPE_PRICE_STARTER: '',
  STRIPE_PRICE_PRO: '',
  SUPPORT_EMAIL: '',
}
process.env.E2E_APP_ENV = JSON.stringify(app)

// E2E_PROD=1 builds and tests the production server, which behaves differently (cookies, security headers).
const server = process.env.E2E_PROD
  ? 'pnpm exec next build && pnpm exec next start -H 127.0.0.1 -p 3100'
  : 'pnpm exec next dev -H 127.0.0.1 -p 3100'

export default defineConfig({
  testDir: 'e2e',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  workers: 1,
  use: { baseURL: APP_URL },
  webServer: { command: server, url: `${APP_URL}/signin`, timeout: 300_000, reuseExistingServer: false, env: app },
})
