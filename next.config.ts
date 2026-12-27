import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { NextConfig } from 'next'

// Secrets live outside the project so they are never committed or synced.
const envFile = join(homedir(), '.fb-autopilot', '.env')
if (existsSync(envFile)) process.loadEnvFile(envFile)

// The development badge sits over buttons in the bottom-left corner.
const config: NextConfig = {
  poweredByHeader: false,
  devIndicators: false,
  // Also on scripts, styles and icons, which the proxy does not handle.
  headers: async () => [
    {
      source: '/:path*',
      headers: [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        { key: 'Cross-Origin-Resource-Policy', value: 'same-origin' },
        { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
      ],
    },
  ],
}
export default config
