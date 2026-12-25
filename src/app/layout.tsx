import type { ReactNode } from 'react'
import { connection } from 'next/server'
import './globals.css'

export const metadata = {
  title: 'FB Autopilot',
  icons: { icon: '/icon-192.png', apple: '/apple-touch-icon.png' },
}
export const viewport = { width: 'device-width', initialScale: 1, themeColor: '#1f4d3a' }

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Every page is rendered per request so it can carry the security nonce.
  await connection()
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  )
}
