import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { getDb } from '@/db/client'
import { runJobs } from './jobs'
import { jobDeps } from './wiring'

// The same file the web app reads.
const envFile = join(homedir(), '.fb-autopilot', '.env')
if (existsSync(envFile)) process.loadEnvFile(envFile)

const EVERY_MS = 30_000
const stop = new AbortController()
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => stop.abort())

async function main() {
  const db = getDb()
  const deps = jobDeps(db)
  console.log('Worker started')
  while (!stop.signal.aborted) {
    try {
      await runJobs(db, deps)
    } catch (error) {
      console.error(`Worker pass failed: ${error instanceof Error ? error.name : 'unknown'}`)
    }
    await sleep(EVERY_MS, undefined, { signal: stop.signal }).catch(() => {})
  }
  process.exit(0)
}

void main()
