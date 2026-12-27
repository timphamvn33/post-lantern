import type { MetadataRoute } from 'next'

/** Lets owners add the app to a phone's home screen. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'PostLantern',
    short_name: 'PostLantern',
    description: 'Keep your business Facebook Page active.',
    start_url: '/posts',
    display: 'standalone',
    background_color: '#000000',
    theme_color: '#000000',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }
}
