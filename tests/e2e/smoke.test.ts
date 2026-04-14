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

// M3 verification: Side panel displays pending capture items in real-time.
// This test verifies that:
// 1. The side panel opens and loads
// 2. The "Test Phase 1 Save" button creates a pending item
// 3. The pending item appears as a card with correct metadata
// 4. The "Indexing..." badge is shown
//
// This exercises the full M3 capture pipeline:
// Panel → Service Worker (one-shot msg) → Offscreen (transaction) → Port notification → Panel update
test('M3: side panel shows pending capture items', async () => {
  const context = await chromium.launchPersistentContext('', {
    headless: false,
    args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`],
  })

  try {
    // Wait for service worker to register
    const sw =
      context.serviceWorkers()[0] ??
      (await context.waitForEvent('serviceworker', { timeout: 10_000 }))
    expect(sw.url()).toMatch(/chrome-extension:\/\//)

    // Open a blank page to attach the side panel to
    const page = await context.newPage()
    await page.goto('about:blank')

    // Get the extension ID from the service worker URL (chrome-extension://XXXXX/...)
    const extensionId = sw.url().split('/')[2]

    // Construct the side panel URL
    const panelUrl = `chrome-extension://${extensionId}/src/panel/index.html`

    // Open the side panel in the same context
    const panelPage = await context.newPage()
    await panelPage.goto(panelUrl)

    // Wait for the M3 section to be visible (contains "Test Phase 1" button)
    await panelPage.waitForSelector('text=M3 — Test Phase 1', { timeout: 5_000 })

    // Get initial pending items count (should be 0 or some baseline)
    const initialCards = await panelPage.locator('li:has-text("Indexing…")').count()

    // Click the "Test Phase 1 Save" button
    const testButton = panelPage.locator('button:has-text("Test Phase 1 Save")')
    await expect(testButton).toBeVisible()
    await testButton.click()

    // Wait for a new pending card to appear
    // This verifies the full pipeline: DB transaction → job notification → UI update
    await panelPage.waitForSelector('li:has-text("Indexing…")', { timeout: 5_000 })

    // Verify at least one more card appeared
    const finalCardCount = await panelPage.locator('li:has-text("Indexing…")').count()
    expect(finalCardCount).toBeGreaterThan(initialCards)

    // Verify the card has the expected structure:
    // - Title text
    // - Item type badge (e.g., "Article")
    // - "Indexing…" status badge
    const newCard = panelPage.locator('li').last()
    await expect(newCard).toContainText('Test Phase 1 Save')
    await expect(newCard).toContainText('Article')
    await expect(newCard).toContainText('Indexing…')

    // Verify the test button is enabled again (not stuck in loading state)
    await expect(testButton).toBeEnabled({ timeout: 10_000 })
  } finally {
    await context.close()
  }
})
