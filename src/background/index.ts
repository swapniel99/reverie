// Service worker: event routing, job queue orchestration, MV3 wake-up recovery.

import type { Envelope } from '../shared/envelope'

// ─── Cross-origin isolation headers ──────────────────────────────────────────
//
// The offscreen document needs COOP + COEP headers for crossOriginIsolated = true,
// which is required by SQLite Wasm's OPFS sync-access-handle VFS (OpfsDb) and
// SharedArrayBuffer. We inject these headers by intercepting the fetch for the
// offscreen HTML before the renderer sees the response.

// FetchEvent is a service-worker-specific type not in lib.dom.d.ts.
interface ServiceWorkerFetchEvent extends Event {
  readonly request: Request
  respondWith(r: Promise<Response>): void
}

self.addEventListener(
  'fetch',
  ((event: ServiceWorkerFetchEvent) => {
    if (!event.request.url.includes('/offscreen/')) return
    event.respondWith(
      fetch(event.request).then((response) => {
        const headers = new Headers(response.headers)
        headers.set('Cross-Origin-Opener-Policy', 'same-origin')
        headers.set('Cross-Origin-Embedder-Policy', 'require-corp')
        return new Response(response.body, {
          status: response.status,
          statusText: response.statusText,
          headers,
        })
      }),
    )
  }) as EventListener,
)

// ─── Offscreen document ───────────────────────────────────────────────────────

const OFFSCREEN_URL = 'src/offscreen/index.html'

// Guard against concurrent creation calls (e.g. two messages arriving simultaneously).
let creatingOffscreen: Promise<void> | null = null

async function ensureOffscreenDocument(): Promise<void> {
  const url = chrome.runtime.getURL(OFFSCREEN_URL)

  const existing = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
    documentUrls: [url],
  })
  if (existing.length > 0) return

  if (creatingOffscreen) return creatingOffscreen

  creatingOffscreen = chrome.offscreen
    .createDocument({
      url,
      reasons: [chrome.offscreen.Reason.WORKERS, chrome.offscreen.Reason.DOM_PARSER],
      justification: 'SQLite Wasm, HNSW, FlexSearch, and Transformers.js compute host',
    })
    .finally(() => {
      creatingOffscreen = null
    })

  return creatingOffscreen
}

// ─── Lifecycle ────────────────────────────────────────────────────────────────

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: 'reverie-save-image',
    title: 'Save Image to Reverie',
    contexts: ['image'],
  })
  chrome.contextMenus.create({
    id: 'reverie-save-highlight',
    title: 'Save Highlight to Reverie',
    contexts: ['selection'],
  })
  chrome.contextMenus.create({
    id: 'reverie-capture-screenshot',
    title: 'Capture Screenshot to Reverie',
    contexts: ['page'],
  })
  console.log('[Reverie] Extension installed.')
})

chrome.contextMenus.onClicked.addListener((_info, _tab) => {
  // Implemented in M3.
})

// Open the side panel when the toolbar icon is clicked.
chrome.action.onClicked.addListener((tab) => {
  if (tab.id !== undefined) {
    chrome.sidePanel.open({ tabId: tab.id })
  }
})

// ─── Message routing ──────────────────────────────────────────────────────────

// Kinds that the offscreen document handles. The SW forwards these after
// ensuring the offscreen document exists.
const OFFSCREEN_KINDS = new Set([
  'ping',
  'backend.detect',
  // M2 — storage layer
  'db.items.insert',
  'db.items.get',
  'db.items.update',
  'db.tags.upsert',
  'db.jobs.enqueue',
  'db.jobs.nextDue',
  'db.jobs.complete',
  'db.jobs.fail',
])

chrome.runtime.onMessage.addListener((message: Envelope, sender, sendResponse) => {
  // Messages tagged 'offscreen' are forwarded copies — ignore them in the SW.
  if (message.target === 'offscreen') return false

  routeMessage(message, sender)
    .then(sendResponse)
    .catch((err: Error) =>
      sendResponse({ id: message.id, kind: 'error', payload: { message: err.message } })
    )
  return true // keep channel open for the async response
})

async function routeMessage(
  message: Envelope,
  sender: chrome.runtime.MessageSender
): Promise<Envelope> {
  if (OFFSCREEN_KINDS.has(message.kind)) {
    await ensureOffscreenDocument()
    // Tag the envelope so the offscreen listener accepts it and other listeners skip it.
    return chrome.runtime.sendMessage({ ...message, target: 'offscreen' })
  }

  if (message.kind === 'content.echo') {
    return handleContentEcho(message, sender)
  }

  throw new Error(`[Reverie] Unknown message kind: "${message.kind}"`)
}

// Injects a function into the sender's tab via chrome.scripting.executeScript and
// returns the result wrapped in an Envelope. Demonstrates on-demand content script
// injection — the real extraction pipeline uses this pattern in M3.
async function handleContentEcho(
  message: Envelope,
  sender: chrome.runtime.MessageSender
): Promise<Envelope> {
  const tabId = (message.payload as { tabId?: number }).tabId ?? sender.tab?.id
  if (tabId === undefined) throw new Error('[Reverie] content.echo: no tabId available')

  const echoPayload = (message.payload as { payload?: unknown }).payload ?? message.payload
  const results = await chrome.scripting.executeScript({
    target: { tabId },
    func: (p: unknown) => p,
    args: [echoPayload],
  })
  return { id: message.id, kind: 'content.echo.response', payload: results[0]?.result ?? null }
}

// ─── Streaming ports ──────────────────────────────────────────────────────────

// Named ports connect the panel to the SW for streaming events (job status, model download).
// The SW side registers ports here; the panel side uses StreamPort from shared/port.ts.
const activePorts = new Map<string, chrome.runtime.Port>()

chrome.runtime.onConnect.addListener((port) => {
  activePorts.set(port.name, port)
  port.onDisconnect.addListener(() => activePorts.delete(port.name))
})

/**
 * Push a streaming event to the named port (e.g. 'job-status', 'model-download').
 * Used in M4+ when the SW needs to fan out progress events to the panel.
 */
export function broadcastPort(name: string, message: Envelope): void {
  activePorts.get(name)?.postMessage(message)
}
