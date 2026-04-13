// Offscreen document: single compute host for SQLite Wasm, HNSW, FlexSearch, and CLIP.
// Created programmatically by the service worker — NOT declared in the manifest.
// All inference, ranking, and index mutation happens here. Implemented across M2–M6.
//
// IMPORTANT: startup code here must be idempotent — this document is torn down after
// 5 minutes of idle and re-created on the next job or query.

import type { Envelope } from '../shared/envelope'

chrome.runtime.onMessage.addListener((message: Envelope, _sender, sendResponse) => {
  if (message.kind === 'ping') {
    const response: Envelope<null> = { id: message.id, kind: 'pong', payload: null }
    sendResponse(response)
  }
  return true // keep the message channel open for async responses
})
