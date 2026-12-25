import { getEnv, type Env } from '@/env'
import { fakeWriter } from './fake'
import { geminiWriter } from './gemini'
import type { Writer } from './writer'

/** Null when no AI key is configured: owners can still write posts themselves. */
export function getWriter(env: Env = getEnv()): Writer | null {
  if (env.AI_FAKE) return fakeWriter()
  return env.GEMINI_API_KEY ? geminiWriter(env.GEMINI_API_KEY) : null
}
