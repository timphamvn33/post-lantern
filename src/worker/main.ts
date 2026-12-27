import { setTimeout as sleep } from 'node:timers/promises'
import { getDb } from '@/db/client'
import { explain } from '@/db/errors'
import { loadSettings } from '@/settings-file'
import { runContent, runInbox, runPublishing } from './jobs'
import { jobDeps } from './wiring'

loadSettings()

const EVERY_MS = 30_000
const stop = new AbortController()
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => stop.abort())

async function main() {
  const db = getDb()
  const deps = jobDeps(db)
  console.log('Worker started')
  // Separate loops, so that slow AI calls delay neither a post that is due nor a new comment.
  const loop = async (name: string, run: typeof runPublishing, everyMs = EVERY_MS) => {
    while (!stop.signal.aborted) {
      try {
        await run(db, deps)
      } catch (error) {
        console.error(`${name} pass failed: ${explain(error)}`)
      }
      await sleep(everyMs, undefined, { signal: stop.signal }).catch(() => {})
    }
  }
  await Promise.all([loop('Publishing', runPublishing), loop('Content', runContent), loop('Inbox', runInbox, 15_000)])
  process.exit(0)
}

void main()
