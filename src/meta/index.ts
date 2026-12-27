import { join } from 'node:path'
import { getEnv, type Env } from '@/env'
import type { MetaClient } from './client'
import { fakeMeta } from './fake'
import { graphClient } from './graph'

/** Null when no Meta app is configured: connecting is then switched off. */
export function getMeta(env: Env = getEnv()): MetaClient | null {
  if (env.META_FAKE) return fakeMeta(join(env.DATA_DIR, 'fake-meta.json'))
  if (!env.META_APP_ID || !env.META_APP_SECRET) return null
  return graphClient({ appId: env.META_APP_ID, appSecret: env.META_APP_SECRET, configId: env.META_CONFIG_ID })
}
