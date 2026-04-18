// Global test setup: define Chrome extension APIs that modules reference at
// module load time (e.g. chrome.runtime.onMessage.addListener).
// This file runs before any test module is imported.

import { vi } from 'vitest'

vi.stubGlobal('chrome', {
  runtime: {
    onMessage: { addListener: vi.fn() },
    onConnect: { addListener: vi.fn() },
    getURL: vi.fn((path: string) => `chrome-extension://test/${path}`),
  },
})
