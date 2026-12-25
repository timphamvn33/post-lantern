import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { getEnv } from '@/env'

export interface Mailer {
  sendLoginLink(to: string, url: string): Promise<void>
}

/** Development only: prints the link and saves it to DATA_DIR/outbox instead of sending email. */
export function devMailer(dataDir: string, print: (line: string) => void = console.log): Mailer {
  return {
    async sendLoginLink(to, url) {
      const outbox = join(dataDir, 'outbox')
      await mkdir(outbox, { recursive: true })
      await writeFile(join(outbox, `${Date.now()}-${crypto.randomUUID()}.json`), JSON.stringify({ to, url }))
      print(`Sign-in link: ${url}`)
    },
  }
}

export function getMailer(): Mailer {
  const env = getEnv()
  // A real email provider is added when the app is first hosted (stage 2).
  if (env.NODE_ENV === 'production') throw new Error('No email provider is configured for production')
  return devMailer(env.DATA_DIR)
}
