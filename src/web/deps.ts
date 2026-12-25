import { getEnv, tokenKey } from '@/env'
import { getMeta } from '@/meta'
import { localStorage } from '@/photos/storage'
import type { PublishDeps } from '@/posts/publish'

/** Null when Facebook is not configured. */
export function publishDeps(): PublishDeps | null {
  const env = getEnv()
  const meta = getMeta(env)
  return meta ? { meta, key: tokenKey(env), storage: localStorage(env.DATA_DIR) } : null
}
