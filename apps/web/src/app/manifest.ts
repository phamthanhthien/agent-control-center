import type { MetadataRoute } from 'next';

// Navy tokens from globals.css: light --primary #1e3a8a.
const NAVY = '#1e3a8a';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Agent Control Center',
    short_name: 'ACC',
    description: 'Local dashboard for rules sync, drift and machines.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: NAVY,
    theme_color: NAVY,
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
