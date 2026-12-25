import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Resend } from 'resend'
import { getEnv, isLocalUrl } from '@/env'

export interface Mailer {
  sendLoginLink(to: string, url: string): Promise<void>
  send(to: string, subject: string, text: string): Promise<void>
}

/** Local only: prints and saves mail to DATA_DIR/outbox instead of sending it. */
export function devMailer(dataDir: string, print: (line: string) => void = console.log): Mailer {
  const save = async (mail: object) => {
    const outbox = join(dataDir, 'outbox')
    await mkdir(outbox, { recursive: true })
    await writeFile(join(outbox, `${Date.now()}-${crypto.randomUUID()}.json`), JSON.stringify(mail))
  }
  return {
    async sendLoginLink(to, url) {
      await save({ to, url })
      print(`Sign-in link: ${url}`)
    },
    async send(to, subject, text) {
      await save({ to, subject, text })
      print(`Email saved to the outbox: ${subject}`)
    },
  }
}

export function resendMailer(apiKey: string, from: string): Mailer {
  const resend = new Resend(apiKey)
  const send = async (to: string, subject: string, text: string) => {
    const { error } = await resend.emails.send({ from, to, subject, text })
    // The provider's message can quote the address, so keep only the error's name.
    if (error) throw new Error(`Email failed: ${error.name}`)
  }
  return {
    send,
    sendLoginLink: (to, url) =>
      send(to, 'Your sign-in link', `Open this link to sign in. It works once, for 15 minutes.\n\n${url}\n\nIf you did not ask for it, ignore this email.`),
  }
}

export function getMailer(): Mailer {
  const env = getEnv()
  if (env.RESEND_API_KEY && env.MAIL_FROM) return resendMailer(env.RESEND_API_KEY, env.MAIL_FROM)
  if (!isLocalUrl(env.APP_URL)) throw new Error('No email provider is configured')
  return devMailer(env.DATA_DIR)
}
