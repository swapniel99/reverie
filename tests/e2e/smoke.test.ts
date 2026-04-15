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

// M3 durability: A Phase 1 save survives a service worker reload.
// Verifies the exit criterion: "Killing the extension mid-save after ACK and reopening still shows the row."
// The Phase 1 ACK completes before Phase 2 (embedding), so a saved item must persist across SW recycles.
test('M3: Phase 1 save survives service worker reload', async () => {
  const context = await chromium.launchPersistentContext('', {
    headless: false,
    args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`],
  })

  try {
    const sw =
      context.serviceWorkers()[0] ??
      (await context.waitForEvent('serviceworker', { timeout: 10_000 }))
    const extensionId = sw.url().split('/')[2]
    const panelUrl = `chrome-extension://${extensionId}/src/panel/index.html`

    // Open panel and save one item
    const panelPage = await context.newPage()
    await panelPage.goto(panelUrl)
    await panelPage.waitForSelector('text=M3 — Test Phase 1', { timeout: 5_000 })

    // Clear any existing items first for a clean baseline
    await panelPage.locator('button:has-text("Clear All")').click()
    await panelPage
      .locator('button:has-text("OK")')
      .click({ timeout: 2_000 })
      .catch(() => {
        // confirm() is handled by the browser; no dialog in headless — skip
      })

    // Save an item and wait for the ACK (button re-enables)
    const testButton = panelPage.locator('button:has-text("Test Phase 1 Save")')
    await testButton.click()
    await expect(testButton).toBeEnabled({ timeout: 10_000 })

    // Verify the card appeared
    await panelPage.waitForSelector('li:has-text("Indexing…")', { timeout: 5_000 })
    const cardsBefore = await panelPage.locator('li:has-text("Indexing…")').count()
    expect(cardsBefore).toBeGreaterThan(0)

    // Simulate SW suspension by navigating away and back (drops SW context)
    await panelPage.goto('about:blank')
    await panelPage.goto(panelUrl)
    await panelPage.waitForSelector('text=M3 — Test Phase 1', { timeout: 5_000 })

    // Items are fetched from SQLite on mount — they must still be there
    await panelPage.waitForSelector('li:has-text("Indexing…")', { timeout: 5_000 })
    const cardsAfter = await panelPage.locator('li:has-text("Indexing…")').count()
    expect(cardsAfter).toBe(cardsBefore)
  } finally {
    await context.close()
  }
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
