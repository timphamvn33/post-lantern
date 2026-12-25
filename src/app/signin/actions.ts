'use server'

import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { consumeLogin, requestLogin } from '@/auth/login'
import { opensLinkHere } from '@/auth/open-here'
import { getDb } from '@/db/client'
import { getEnv } from '@/env'
import { getMailer } from '@/mail/mailer'
import { currentUser, findBusinessId, setSessionCookie } from '@/web/current-user'

export async function sendLink(form: FormData) {
  // The last entry is the one added by the nearest server, not one the visitor supplied.
  const sent = await headers()
  const ip = sent.get('x-forwarded-for')?.split(',').at(-1)?.trim() || 'unknown'
  const env = getEnv()
  const mailer = getMailer()
  let link: string | undefined
  const remembering = {
    ...mailer,
    async sendLoginLink(to: string, url: string) {
      await mailer.sendLoginLink(to, url)
      link = url
    },
  }
  const result = await requestLogin(getDb(), remembering, {
    email: String(form.get('email') ?? ''),
    ip,
    appUrl: env.APP_URL,
  })
  if (link && opensLinkHere(env, sent.get('host'))) {
    const { pathname, search } = new URL(link)
    redirect(pathname + search)
  }
  // Same answer whether or not the address has an account.
  redirect(result.ok ? '/signin?status=sent' : `/signin?status=${result.reason}`)
}

export async function confirmSignIn(form: FormData) {
  const result = await consumeLogin(getDb(), String(form.get('token') ?? ''))
  // A second click finds the link used, although the first one already signed this browser in.
  const user = result ?? (await currentUser()) ?? redirect('/signin?status=bad_link')
  if (result) await setSessionCookie(result.sessionToken)
  redirect((await findBusinessId(user.userId)) ? '/settings' : '/setup')
}
