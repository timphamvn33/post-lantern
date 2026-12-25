import { getEnv, type Env } from '@/env'
import { claudeWriter } from './claude'
import { fakeWriter } from './fake'
import type { Writer } from './writer'

/** Null when no AI key is configured: owners can still write posts themselves. */
export function getWriter(env: Env = getEnv()): Writer | null {
  if (env.AI_FAKE) return fakeWriter()
  return env.ANTHROPIC_API_KEY ? claudeWriter(env.ANTHROPIC_API_KEY) : null
}
