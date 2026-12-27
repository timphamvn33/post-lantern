import type { ReactNode } from 'react'
import { Chakra_Petch, Inter } from 'next/font/google'
import { cookies } from 'next/headers'
import { connection } from 'next/server'
import { ThemeToggle } from './theme-toggle'
import './globals.css'

// Downloaded when the app is built and served from here, so visitors contact no one else.
const display = Chakra_Petch({ subsets: ['latin'], weight: ['600', '700'], variable: '--font-display' })
const body = Inter({ subsets: ['latin'], variable: '--font-body' })

export const metadata = {
  title: 'PostLantern',
  icons: { icon: '/icon-192.png', apple: '/apple-touch-icon.png' },
}
export const viewport = { width: 'device-width', initialScale: 1, themeColor: [
  { media: '(prefers-color-scheme: light)', color: '#f0f2f5' },
  { media: '(prefers-color-scheme: dark)', color: '#000000' },
] }

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Every page is rendered per request so it can carry the security nonce.
  await connection()
  const saved = (await cookies()).get('theme')?.value
  const theme = saved === 'light' || saved === 'dark' ? saved : undefined
  return (
    <html lang="en" data-theme={theme} className={`${display.variable} ${body.variable}`}>
      {/* Extensions such as Grammarly add attributes here before React starts. */}
      <body suppressHydrationWarning>
        <ThemeToggle />
        {children}
      </body>
    </html>
  )
}
