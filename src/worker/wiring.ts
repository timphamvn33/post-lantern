import { getWriter } from '@/ai'
import { getEnv, tokenKey } from '@/env'
import { getMailer } from '@/mail/mailer'
import { getMeta } from '@/meta'
import { localStorage } from '@/photos/storage'
import type { JobDeps } from './jobs'

export function jobDeps(): JobDeps {
  const env = getEnv()
  const meta = getMeta(env)
  return {
    meta,
    key: meta ? tokenKey(env) : null,
    writer: getWriter(env),
    mailer: getMailer(),
    storage: localStorage(env.DATA_DIR),
    appUrl: env.APP_URL,
  }
}
