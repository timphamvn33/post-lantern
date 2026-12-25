import type { ReactNode } from 'react'
import { connection } from 'next/server'

export const metadata = { title: 'FB Autopilot' }

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Every page is rendered per request so it can carry the security nonce.
  await connection()
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  )
}
