import { setTimeout as sleep } from 'node:timers/promises'
import { getDb } from '@/db/client'
import { explain } from '@/db/errors'
import { loadSettings } from '@/settings-file'
import { runContent, runPublishing } from './jobs'
import { jobDeps } from './wiring'

loadSettings()

const EVERY_MS = 30_000
const stop = new AbortController()
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => stop.abort())

async function main() {
  const db = getDb()
  const deps = jobDeps(db)
  console.log('Worker started')
  // Two loops, so that slow AI calls never delay a post that is due.
  const loop = async (name: string, run: typeof runPublishing) => {
    while (!stop.signal.aborted) {
      try {
        await run(db, deps)
      } catch (error) {
        console.error(`${name} pass failed: ${explain(error)}`)
      }
      await sleep(EVERY_MS, undefined, { signal: stop.signal }).catch(() => {})
    }
  }
  await Promise.all([loop('Publishing', runPublishing), loop('Content', runContent)])
  process.exit(0)
}

void main()
