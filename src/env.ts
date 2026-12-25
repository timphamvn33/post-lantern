import { homedir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'

const schema = z
  .object({
    DATABASE_URL: z.string({ error: 'DATABASE_URL is required' }).min(1, 'DATABASE_URL is required'),
    APP_URL: z.url({ error: 'APP_URL must be a URL' }).transform((v) => new URL(v).origin),
    DATA_DIR: z.string().min(1).default(() => join(homedir(), '.fb-autopilot', 'data')),
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  })
  .refine((e) => e.NODE_ENV !== 'production' || e.APP_URL.startsWith('https://'), {
    path: ['APP_URL'],
    message: 'APP_URL must use https in production',
  })

export type Env = z.infer<typeof schema>

export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = schema.safeParse(source)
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
