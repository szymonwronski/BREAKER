import { VitePWA } from 'vite-plugin-pwa'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import basicSsl from '@vitejs/plugin-basic-ssl'

// Everything the app needs offline (incl. public/warsaw.geojson) must match here.
export const PRECACHE_GLOB_PATTERNS = ['**/*.{js,css,html,ico,png,svg,json,geojson,woff2}']

// https://vitejs.dev/config/
export default defineConfig({
  // Phones on the LAN need a secure context for the service worker and camera (TECH_STACK.md §2.7):
  // self-signed HTTPS (accept the warning once per device) on all interfaces.
  server: { host: true },
  preview: { host: true },
  plugins: [
    react(),
    tailwindcss(),
    basicSsl(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'auto',

      // Hand-made icons in public/icons (from design/assets/app-icons); index.html links the favicons.
      // Fields follow design/assets/app-icons/manifest.webmanifest.
      manifest: {
        name: 'BREAKER · MCZK Warszawa',
        short_name: 'BREAKER',
        description: 'Offline prognoza 4 h efektu domina i plan przerwania kaskady dla centrów zarządzania kryzysowego.',
        lang: 'pl',
        dir: 'ltr',
        start_url: '/hq',
        scope: '/',
        display: 'standalone',
        orientation: 'any',
        background_color: '#0b0b0a',
        theme_color: '#0b0b0a',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: '/icons/favicon.svg', sizes: 'any', type: 'image/svg+xml' },
        ],
        shortcuts: [
          { name: 'Sztab /hq', url: '/hq', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
          { name: 'Teren /field', url: '/field', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
        ],
      },

      workbox: {
        globPatterns: PRECACHE_GLOB_PATTERNS,
        navigateFallback: 'index.html',
        cleanupOutdatedCaches: true,
        clientsClaim: true,
      },

      devOptions: {
        enabled: false,
        navigateFallback: 'index.html',
        suppressWarnings: true,
        type: 'module',
      },
    }),
  ],
})
