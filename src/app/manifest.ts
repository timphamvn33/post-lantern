import type { MetadataRoute } from 'next'

/** Lets owners add the app to a phone's home screen. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'FB Autopilot',
    short_name: 'Autopilot',
    description: 'Keep your business Facebook Page active.',
    start_url: '/posts',
    display: 'standalone',
    background_color: '#f7f3e9',
    theme_color: '#1f4d3a',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }
}
