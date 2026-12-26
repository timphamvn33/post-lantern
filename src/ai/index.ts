import { getEnv, type Env } from '@/env'
import { fakeIllustrator, fakeWriter } from './fake'
import { geminiIllustrator, geminiWriter } from './gemini'
import type { Illustrator } from './picture'
import type { Writer } from './writer'

/** Null when no AI key is configured: owners can still write posts themselves. */
export function getWriter(env: Env = getEnv()): Writer | null {
  if (env.AI_FAKE) return fakeWriter()
  return env.GEMINI_API_KEY ? geminiWriter(env.GEMINI_API_KEY) : null
}

export function getIllustrator(env: Env = getEnv()): Illustrator | null {
  if (env.AI_FAKE) return fakeIllustrator()
  return env.GEMINI_API_KEY ? geminiIllustrator(env.GEMINI_API_KEY) : null
}
