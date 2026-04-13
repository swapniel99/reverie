import { defineConfig } from '@playwright/test'
import path from 'path'

// Extension must be built before running e2e tests: pnpm build
export const extensionPath = path.resolve(import.meta.dirname, 'dist')

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 30_000,
  // Chrome extensions require a headed browser; use xvfb-run on Linux CI.
  use: {
    headless: false,
  },
})
