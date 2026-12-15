import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vitest/config'
import type { Plugin } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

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
      // Check the whole static dependency graph, including vendor chunks.
      const roots = Object.values(bundle).filter(file => file.type === 'chunk' && file.isEntry)
      const visited = new Set<string>()
      function visit(key: string) {
        const file = bundle[key]
        if (!file || file.type !== 'chunk' || visited.has(key)) return
        visited.add(key)
        for (const id of Object.keys(file.modules)) {
          if (/\/node_modules\/(?:pdfjs-dist|@zxing|tesseract.js|read-excel-file)\//.test(id.replaceAll('\\', '/'))) {
            throw new Error('Scanner or invoice reader was pulled into the initial application')
          }
        }
        file.imports.forEach(visit)
      }
      for (const root of roots) visit(root.fileName)
      const sizes = [...visited].map(key => {
        const file = bundle[key]
        return { file: key, bytes: file.type === 'chunk' ? Buffer.byteLength(file.code) : 0 }
      })
      console.log('PERF10-STATIC-JS ' + JSON.stringify({ sizes, total: sizes.reduce((sum, row) => sum + row.bytes, 0) }))
      console.log('DESIGN_BUILD_GRAPH ' + JSON.stringify({ graphModules: graph.length, renderedModules: new Set(rendered).size, legacy }))
    },
  }
}

// Serve pinned language models from the same origin on demand. No CDN is
// contacted by the OCR engine; avoid adding megabytes to first startup.
function invoiceOcrModels(): Plugin {
  const model = (language: string) => readFileSync(resolve(process.cwd(), 'node_modules', '@tesseract.js-data', language, '4.0.0_best_int', language + '.traineddata.gz'))
  return {
    name: 'invoice-ocr-models',
    configureServer(server) {
      server.middlewares.use((req,res,next)=>{
        const language=/^\/ocr-models\/v1\/(ara|eng)\.traineddata\.gz$/.exec(req.url?.split('?')[0] || '')?.[1]
        if(!language){next();return}
        res.setHeader('Content-Type','application/gzip')
        res.end(model(language))
      })
    },
    generateBundle(){
      for(const language of ['ara','eng'])this.emitFile({type:'asset',fileName:'ocr-models/v1/'+language+'.traineddata.gz',source:model(language)})
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  // Keep the development renderer and all React consumers on one runtime.
  // Pre-bundle the core entry points together before serving the first page;
  // late optimizer discovery can otherwise split the hook dispatcher.
  resolve: {
    dedupe: ['react', 'react-dom', 'react-router', 'react-router-dom'],
  },
  optimizeDeps: {
    include: ['react', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'react-dom', 'react-dom/client', 'react-router', 'react-router-dom'],
  },
  // Keep stable dependencies cacheable when an application chunk changes.
  // Scanner, document readers and OCR remain behind their dynamic imports.
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'supabase-client', test: /node_modules[\\/]@supabase[\\/]/ },
            { name: 'react-runtime', test: /node_modules[\\/](?:react|react-dom|scheduler|react-router|react-router-dom)[\\/]/ },
          ],
        },
      },
    },
  },
  // Several tests reset the same named fake IndexedDB database. Run test files
  // serially so their delete/open cycles cannot race across workers.
  test: {
    fileParallelism: false,
  },
  plugins: [
    ...(process.env.DESIGN_DISCOVERY_BUILD === '1' ? [discoveryBuildAudit()] : []),
    react(),
    invoiceOcrModels(),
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
        // Only the optional OCR engine is lazy cached. Preserve the regular
        // application precache and its existing size limit.
        globIgnores: ['**/tesseract-core-lstm.wasm-*.js'],
        runtimeCaching: [{
          urlPattern: /\/assets\/tesseract-core-lstm\.wasm-[^/]+\.js$|\/ocr-models\/v1\/(ara|eng)\.traineddata\.gz$/,
          handler: 'CacheFirst',
          options: { cacheName: 'invoice-ocr-v1', expiration: { maxEntries: 5, maxAgeSeconds: 60 * 60 * 24 * 90 }, cacheableResponse: { statuses: [200] } },
        }],
      },
    }),
  ],
})
