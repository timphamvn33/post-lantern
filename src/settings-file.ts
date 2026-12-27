import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** Loads the owner's settings, kept outside the project. The web app reads the same file. */
export function loadSettings(): void {
  const file = join(homedir(), '.fb-autopilot', '.env')
  if (existsSync(file)) process.loadEnvFile(file)
  // Only the website would read this one, so the two would disagree.
  if (existsSync('.env')) console.warn(`Warning: move the .env in the project folder to ${file}`)
}
