import { test, expect, chromium } from '@playwright/test'
import { extensionPath } from '../../playwright.config'

// Smoke test: verifies the extension loads in Chrome and its service worker registers.
// Prerequisites: run `pnpm build` before `pnpm test:e2e`.
test('extension service worker registers successfully', async () => {
  const context = await chromium.launchPersistentContext('', {
    headless: false,
    args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`],
  })

  // Wait for the service worker to come up (it may already be registered)
  const sw =
    context.serviceWorkers()[0] ??
    (await context.waitForEvent('serviceworker', { timeout: 10_000 }))

  expect(sw.url()).toMatch(/chrome-extension:\/\//)

  await context.close()
})
