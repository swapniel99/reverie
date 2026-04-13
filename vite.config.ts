import { defineConfig } from 'vite'
import { crx } from '@crxjs/vite-plugin'
import preact from '@preact/preset-vite'
import manifest from './manifest.config'

export default defineConfig({
  plugins: [preact(), crx({ manifest })],
  build: {
    rollupOptions: {
      // Offscreen document is created programmatically — not declared in the manifest —
      // so we bundle it as an explicit rollup input.
      input: {
        offscreen: 'src/offscreen/index.html',
      },
    },
  },
})
