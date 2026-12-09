import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vitest/config'
import { VitePWA } from 'vite-plugin-pwa'

// https://vite.dev/config/
export default defineConfig({
  // Several tests reset the same named fake IndexedDB database. Run test files
  // serially so their delete/open cycles cannot race across workers.
  test: {
    fileParallelism: false,
    // Vitest stubs CSS imports by default. Enable the CSS pipeline so ?raw
    // stylesheet imports in source-contract tests retain their actual contents.
    css: true,
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg'],
      manifest: {
        name: 'دفتر المحل الذكي',
        short_name: 'دفتر المحل',
        description: 'إدارة المحلات الصغيرة باللغة العربية',
        lang: 'ar',
        dir: 'rtl',
        theme_color: '#0F2A47',
        background_color: '#F4F6F8',
        display: 'standalone',
        start_url: '/',
        icons: [
          {
            src: '/favicon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any maskable',
          },
        ],
      },
      workbox: {
        navigateFallback: '/index.html',
      },
    }),
  ],
})
