import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'

const optional = z.string().min(1).optional()
const flag = z.enum(['0', '1']).optional().transform((v) => v === '1')

export const isLocalUrl = (url: string) => ['localhost', '127.0.0.1'].includes(new URL(url).hostname)

const schema = z
  .object({
    DATABASE_URL: z.string({ error: 'DATABASE_URL is required' }).min(1, 'DATABASE_URL is required'),
    APP_URL: z.url({ error: 'APP_URL must be a URL' }).transform((v) => new URL(v).origin),
    DATA_DIR: z.string().min(1).default(() => join(homedir(), '.fb-autopilot', 'data')),
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    TOKEN_KEY: z
      .string()
      .refine((v) => Buffer.from(v, 'base64').length === 32, 'TOKEN_KEY must be 32 bytes in base64')
      .optional(),
    META_APP_ID: optional,
    META_APP_SECRET: optional,
    META_CONFIG_ID: optional,
    META_WEBHOOK_VERIFY_TOKEN: optional,
    META_INBOX: flag,
    META_FAKE: flag,
    ANTHROPIC_API_KEY: optional,
    AI_FAKE: flag,
    RESEND_API_KEY: optional,
    MAIL_FROM: optional,
    STRIPE_SECRET_KEY: optional,
    STRIPE_WEBHOOK_SECRET: optional,
    STRIPE_PRICE_STARTER: optional,
    STRIPE_PRICE_PRO: optional,
    SUPPORT_EMAIL: optional,
  })
  .superRefine((e, ctx) => {
    const issue = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message })
    const local = isLocalUrl(e.APP_URL)
    if (e.NODE_ENV === 'production' && !local && !e.APP_URL.startsWith('https://')) {
      issue('APP_URL', 'APP_URL must use https in production')
    }
    if (e.META_FAKE && !local) issue('META_FAKE', 'META_FAKE works only on localhost')
    if (e.AI_FAKE && !local) issue('AI_FAKE', 'AI_FAKE works only on localhost')
    const stripe = [e.STRIPE_SECRET_KEY, e.STRIPE_WEBHOOK_SECRET, e.STRIPE_PRICE_STARTER, e.STRIPE_PRICE_PRO]
    if (stripe.some(Boolean) && !stripe.every(Boolean)) issue('STRIPE_SECRET_KEY', 'Set all four STRIPE_ values, or none')
    if (e.META_APP_ID && e.META_APP_SECRET && !e.TOKEN_KEY) issue('TOKEN_KEY', 'TOKEN_KEY is required to connect Facebook')
  })

export type Env = z.infer<typeof schema>

export function parseEnv(source: Record<string, string | undefined>): Env {
  const set = Object.fromEntries(Object.entries(source).filter(([, v]) => v !== ''))
  const result = schema.safeParse(set)
  if (!result.success) {
    // Names and messages only: values may be secrets.
    throw new Error(result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '))
  }
  return result.data
}

let cached: Env | undefined

export function getEnv(): Env {
  cached ??= parseEnv(process.env)
  return cached
}

/** The key for stored Facebook tokens. The fixed fallback exists only for the local stand-in. */
export function tokenKey(env: Env = getEnv()): Buffer {
  if (env.TOKEN_KEY) return Buffer.from(env.TOKEN_KEY, 'base64')
  if (env.META_FAKE && isLocalUrl(env.APP_URL)) return createHash('sha256').update('local stand-in only').digest()
  throw new Error('TOKEN_KEY is not set')
}
