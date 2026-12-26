import { getIllustrator, getWriter } from '@/ai'
import { billing, getSubscription, planAllows, PLANS, type PlanId } from '@/billing/billing'
import type { Db } from '@/db/client'
import { getEnv, tokenKey } from '@/env'
import { getMailer } from '@/mail/mailer'
import { getMeta } from '@/meta'
import { localStorage } from '@/photos/storage'
import type { JobDeps } from './jobs'

export function jobDeps(db: Db): JobDeps {
  const env = getEnv()
  const charged = billing(env) !== null
  const meta = getMeta(env)
  return {
    meta,
    key: meta ? tokenKey(env) : null,
    writer: getWriter(env),
    illustrator: getIllustrator(env),
    mailer: getMailer(),
    storage: localStorage(env.DATA_DIR),
    appUrl: env.APP_URL,
    inbox: env.META_INBOX,
    ...(charged && {
      allowed: (ctx) => planAllows(db, ctx),
      weeklyLimit: async (ctx) => PLANS[((await getSubscription(db, ctx))?.plan ?? 'starter') as PlanId].postsPerWeek,
    }),
  }
}
