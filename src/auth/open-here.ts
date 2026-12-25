import { isLocalUrl } from '@/env'

type Settings = { NODE_ENV: string; APP_URL: string; RESEND_API_KEY?: string; MAIL_FROM?: string }

/**
 * Local practice only: may the sign-in link open straight away, without any email?
 * Whoever gets the link is signed in as the address they typed, so all of these must hold:
 * a development server, no email provider, and a visitor on this computer (not a tunnel).
 */
export function opensLinkHere(env: Settings, host: string | null): boolean {
  if (env.NODE_ENV !== 'development' || !isLocalUrl(env.APP_URL)) return false
  if (env.RESEND_API_KEY && env.MAIL_FROM) return false
  const visitor = `http://${host}`
  return host !== null && URL.canParse(visitor) && isLocalUrl(visitor)
}
