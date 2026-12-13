import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vitest/config'
import type { Plugin } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

// CI-only observation of the actual module graph; never changes the bundle.
function discoveryBuildAudit(): Plugin {
  return {
    name: 'design-discovery-build-audit',
    apply: 'build',
    generateBundle(_options, bundle) {
      const graph = Array.from(this.getModuleIds(), id => id.replaceAll('\\', '/'))
      const rendered = Object.values(bundle).flatMap(file => file.type === 'chunk' ? Object.keys(file.modules).map(id => id.replaceAll('\\', '/')) : [])
      const sourcePath = (id: string, path: string) => id.split('?')[0].endsWith('/' + path)
      const legacy = ['src/DaftarAlMahallMobile.tsx', 'src/App.css', 'src/components/AppShell.tsx'].map(path => ({ path, inGraph: graph.some(id => sourcePath(id, path)), inChunks: rendered.some(id => sourcePath(id, path)) }))
      if (legacy.some(file => file.inGraph || file.inChunks)) throw new Error('Preserved legacy source entered the live build graph')
      console.log('DESIGN_BUILD_GRAPH ' + JSON.stringify({ graphModules: graph.length, renderedModules: new Set(rendered).size, legacy }))
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  // Several tests reset the same named fake IndexedDB database. Run test files
  // serially so their delete/open cycles cannot race across workers.
  test: {
    fileParallelism: false,
  },
  plugins: [
    ...(process.env.DESIGN_DISCOVERY_BUILD === '1' ? [discoveryBuildAudit()] : []),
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
        theme_color: '#092D2B',
        background_color: '#092D2B',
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
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
      },
    }),
  ],
})
