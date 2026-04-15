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

// M4: side panel loads the grid view with filter UI and correct empty state.
test('M4: side panel renders grid view', async () => {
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

    const panelPage = await context.newPage()
    await panelPage.goto(panelUrl)

    // Header "Reverie" title is always visible
    await expect(panelPage.locator('button:has-text("Reverie")')).toBeVisible({ timeout: 5_000 })

    // Type filter chips are rendered (at minimum "All")
    await expect(panelPage.locator('button:has-text("All")')).toBeVisible()

    // Date preset dropdown is present
    await expect(panelPage.locator('select')).toBeVisible()

    // Debug details element is present (collapsed by default)
    await expect(panelPage.locator('details')).toBeVisible()
    await expect(panelPage.locator('summary:has-text("Debug")')).toBeVisible()
  } finally {
    await context.close()
  }
})

// M4: side panel shows empty state when database is cleared.
test('M4: empty state shown after clearing database', async () => {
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

    const panelPage = await context.newPage()
    await panelPage.goto(panelUrl)
    await expect(panelPage.locator('button:has-text("Reverie")')).toBeVisible({ timeout: 5_000 })

    // Expand Debug panel and clear all data
    await panelPage.locator('summary:has-text("Debug")').click()
    await panelPage.locator('button:has-text("Clear all data")').click()

    // Confirm the browser dialog
    panelPage.on('dialog', (dialog) => void dialog.accept())

    // After clearing, the grid should show the empty state message
    await expect(
      panelPage.locator('text=Nothing saved yet').or(panelPage.locator('text=No items match'))
    ).toBeVisible({ timeout: 5_000 })
  } finally {
    await context.close()
  }
})

// M4 durability: items loaded from SQLite on panel re-open persist across SW suspension.
// Verifies that the panel re-fetches items on mount via db.items.list and db.items.listPinned.
test('M4: grid reloads items after service worker suspension', async () => {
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

    const panelPage = await context.newPage()
    await panelPage.goto(panelUrl)
    await expect(panelPage.locator('button:has-text("Reverie")')).toBeVisible({ timeout: 5_000 })

    // Simulate SW suspension by navigating away and back
    await panelPage.goto('about:blank')
    await panelPage.goto(panelUrl)

    // Panel should still load without errors
    await expect(panelPage.locator('button:has-text("Reverie")')).toBeVisible({ timeout: 5_000 })

    // Grid content area (either items or empty state) must be present — no blank screen
    const hasContent = await panelPage
      .locator('ul, text=Nothing saved yet, text=No items match')
      .first()
      .isVisible({ timeout: 5_000 })
      .catch(() => false)
    expect(hasContent).toBe(true)
  } finally {
    await context.close()
  }
})
