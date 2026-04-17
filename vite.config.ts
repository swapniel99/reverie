import { defineConfig } from 'vite'
import { crx } from '@crxjs/vite-plugin'
import preact from '@preact/preset-vite'
import manifest from './manifest.config'

export default defineConfig({
  plugins: [preact(), crx({ manifest })],
  build: {
    // Transformers.js (~480 kB) + hnswlib-wasm (~710 kB) make large chunks unavoidable.
    // This is expected for an ML extension with on-device inference and HNSW indexing.
    chunkSizeWarningLimit: 750,
    rollupOptions: {
      // Offscreen document is created programmatically — not declared in the manifest —
      // so we bundle it as an explicit rollup input.
      input: {
        offscreen: 'src/offscreen/index.html',
      },
    },
  },
  // Prevent Vite from pre-bundling sqlite-wasm. It uses import.meta.url internally
  // to resolve the .wasm binary, which only works correctly when the package is loaded
  // as-is rather than through Vite's optimiser.
  optimizeDeps: {
    exclude: ['@sqlite.org/sqlite-wasm', 'hnswlib-wasm'],
  },
})
