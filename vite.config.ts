import { VitePWA } from 'vite-plugin-pwa'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Everything the app needs offline (incl. public/warsaw.geojson) must match here.
export const PRECACHE_GLOB_PATTERNS = ['**/*.{js,css,html,ico,png,svg,json,geojson,woff2}']

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'auto',

      pwaAssets: {
        disabled: false,
        config: true,
      },

      manifest: {
        name: 'BREAKER',
        short_name: 'BREAKER',
        description: 'Offline-first urban cascading-failure predictor',
        theme_color: '#05070A',
        background_color: '#05070A',
        display: 'standalone',
        start_url: '/hq',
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
