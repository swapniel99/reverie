// Service worker: event routing, job queue orchestration, MV3 wake-up recovery.

import type { Envelope } from '../shared/envelope'
import type { InsertItem } from '../offscreen/db'
import type { ContentRequest, ExtractionResult } from '../content/index'
import type { ImageMetadata } from '../shared/metadata'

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

self.addEventListener('fetch', ((event: ServiceWorkerFetchEvent) => {
  const url = new URL(event.request.url)
  const isExtensionOrigin = url.origin === location.origin

  // 1. Offscreen document isolation (COOP + COEP)
  if (isExtensionOrigin && url.pathname.includes('/offscreen/')) {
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
      })
    )
    return
  }

  // 2. Cross-origin subresource proxy (images/videos)
  // Fixes broken images on Wikipedia/Articles by injecting CORP headers.
  if (
    !isExtensionOrigin &&
    (event.request.destination === 'image' || event.request.destination === 'video')
  ) {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          const headers = new Headers(response.headers)
          headers.set('Cross-Origin-Resource-Policy', 'cross-origin')
          return new Response(response.body, {
            status: response.status,
            statusText: response.statusText,
            headers,
          })
        })
        .catch((err) => {
          console.error('[Reverie] SW Proxy failed:', url.href, err)
          return fetch(event.request)
        })
    )
  }
}) as EventListener)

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

  creatingOffscreen = (async () => {
    try {
      await chrome.offscreen.createDocument({
        url,
        reasons: [chrome.offscreen.Reason.WORKERS, chrome.offscreen.Reason.DOM_PARSER],
        justification: 'SQLite Wasm, HNSW, FlexSearch, and Transformers.js compute host',
      })
      // Small delay to let the offscreen document initialize and be ready for messages
      await new Promise((resolve) => setTimeout(resolve, 100))
    } catch (err) {
      console.error('[Reverie] Offscreen creation failed:', err)
      throw err
    } finally {
      creatingOffscreen = null
    }
  })()

  return creatingOffscreen
}

// ─── Lifecycle ────────────────────────────────────────────────────────────────

chrome.runtime.onInstalled.addListener(() => {
  // Remove stale menus first to avoid duplicate-id errors on extension reload.
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'reverie-save-page',
      title: 'Save Page to Reverie (⌘⇧S)',
      contexts: ['page'],
    })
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
  })

  // Set up periodic alarm for job recovery (survives SW suspension)
  chrome.alarms.create('reverie-job-dispatch', { periodInMinutes: 1 })

  console.log('[Reverie] Extension installed.')
})

// Resume any pending jobs on SW wake-up
chrome.runtime.onStartup.addListener(() => {
  void dispatchPendingJobs()
})

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (!tab?.id) return
  const tabId = tab.id

  switch (info.menuItemId) {
    case 'reverie-save-page':
      handleSavePage(tabId).catch((err: Error) => console.error('[Reverie] Save page failed:', err))
      break

    case 'reverie-save-image':
      if (info.srcUrl) {
        handleSaveImage(tabId, info.srcUrl).catch((err: Error) =>
          console.error('[Reverie] Save image failed:', err)
        )
      }
      break

    case 'reverie-save-highlight':
      handleSaveHighlight(tabId).catch((err: Error) =>
        console.error('[Reverie] Save highlight failed:', err)
      )
      break

    case 'reverie-capture-screenshot':
      handleCaptureScreenshot(tab).catch((err: Error) =>
        console.error('[Reverie] Screenshot failed:', err)
      )
      break
  }
})

// Open the side panel when the toolbar icon is clicked.
chrome.action.onClicked.addListener((tab) => {
  if (tab.id !== undefined) {
    chrome.sidePanel.open({ tabId: tab.id })
  }
})

// Listen for keyboard shortcuts defined in the manifest.
chrome.commands.onCommand.addListener((command, tab) => {
  console.log('[Reverie] Received command:', command)
  if (command === 'save-page' && tab?.id !== undefined) {
    handleSavePage(tab.id).catch((err: Error) =>
      console.error('[Reverie] Keyboard save failed:', err)
    )
  } else if (command === 'toggle-panel') {
    handleTogglePanel(tab).catch((err: Error) =>
      console.error('[Reverie] Toggle panel failed:', err)
    )
  }
})

// ─── Side panel toggle ────────────────────────────────────────────────────────

/** Open or close the side panel. */
async function handleTogglePanel(tab?: chrome.tabs.Tab): Promise<void> {
  // If we have an active port to the panel, it's likely open.
  const isPanelOpen = activePorts.has('job-status') || activePorts.has('debug')

  if (isPanelOpen) {
    // Tell the panel to close itself.
    broadcastPort('job-status', {
      id: crypto.randomUUID(),
      kind: 'panel.close',
      payload: {},
    })
  } else {
    // Open the side panel for the current window.
    if (tab?.windowId !== undefined) {
      await chrome.sidePanel.open({ windowId: tab.windowId })
    } else {
      // Fallback: get current window if tab context is missing.
      const win = await chrome.windows.getCurrent()
      await chrome.sidePanel.open({ windowId: win.id! })
    }
  }
}

// ─── Icon pulse ───────────────────────────────────────────────────────────────

/** Show a "capturing" badge on the toolbar icon while a save is in flight. */
function setBadgeCapturing(tabId: number): void {
  chrome.action.setBadgeText({ text: '…', tabId })
  chrome.action.setBadgeBackgroundColor({ color: '#6366f1', tabId }) // accent color
}

function clearBadge(tabId: number): void {
  chrome.action.setBadgeText({ text: '', tabId })
}

// ─── Save handlers ────────────────────────────────────────────────────────────

/** Ask the content script on a tab to extract content and return the result. */
async function requestExtraction(
  tabId: number,
  request: ContentRequest
): Promise<ExtractionResult> {
  return new Promise<ExtractionResult>((resolve, reject) => {
    chrome.tabs.sendMessage(tabId, request, (response: ExtractionResult | null) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message))
      } else if (response === null) {
        reject(new Error('[Reverie] Content script returned null'))
      } else {
        resolve(response)
      }
    })
  })
}

/** Shape pushed over the 'job-status' port after every Phase 1 save (and later M6 transitions). */
type JobStatusPayload = {
  itemId: number
  jobId: number
  title: string
  item_type: string
  status: 'pending_embedding' | 'indexed' | 'failed'
}

/**
 * Persist an item + embed job atomically (Phase 1).
 * Returns both ids so callers can broadcast a job.status event.
 */
async function persistPhase1(item: InsertItem): Promise<{ itemId: number; jobId: number }> {
  await ensureOffscreenDocument()

  const port = chrome.runtime.connect({ name: 'offscreen-persist' })

  return new Promise((resolve, reject) => {
    let settled = false

    const timer = setTimeout(() => {
      port.disconnect()
      if (!settled) {
        settled = true
        reject(new Error('[Reverie] persistPhase1 port timeout'))
      }
    }, 30_000)

    port.onMessage.addListener(
      (response: { ok: boolean; result: { itemId: number; jobId: number }; error: string }) => {
        clearTimeout(timer)
        settled = true
        port.disconnect()

        if (response.ok) {
          resolve(response.result)
        } else {
          reject(new Error(response.error))
        }
      }
    )

    port.onDisconnect.addListener(() => {
      clearTimeout(timer)
      if (!settled) {
        settled = true
        reject(new Error('[Reverie] persistPhase1 port disconnected unexpectedly'))
      }
    })

    port.postMessage({
      kind: 'db.phase1.save',
      payload: item,
    })
  })
}

/** Notify the side panel (if open) that a new item is pending embedding. */
function notifyJobStatus(payload: JobStatusPayload): void {
  const envelope = {
    id: crypto.randomUUID(),
    kind: 'job.status',
    payload,
  }
  broadcastPort('job-status', envelope)
}

async function handleSavePage(tabId: number): Promise<void> {
  setBadgeCapturing(tabId)
  try {
    const extraction = await requestExtraction(tabId, { kind: 'extract.page' })
    const item = extractionToInsertItem(extraction)
    const { itemId, jobId } = await persistPhase1(item)
    notifyJobStatus({
      itemId,
      jobId,
      title: item.title,
      item_type: item.item_type,
      status: 'pending_embedding',
    })
    void dispatchPendingJobs()
  } catch (err: unknown) {
    console.error('[Reverie] Save page failed:', err)
    broadcastPort('debug', {
      id: crypto.randomUUID(),
      kind: 'debug.error',
      payload: { message: `Save page error: ${(err as Error).message}` },
    })
  } finally {
    clearBadge(tabId)
  }
}

async function handleSaveImage(tabId: number, imageUrl: string): Promise<void> {
  setBadgeCapturing(tabId)

  try {
    const extraction = await requestExtraction(tabId, {
      kind: 'extract.image',
      imageUrl,
    })
    const item = extractionToInsertItem(extraction)
    const { itemId, jobId } = await persistPhase1(item)
    notifyJobStatus({
      itemId,
      jobId,
      title: item.title,
      item_type: item.item_type,
      status: 'pending_embedding',
    })
    void dispatchPendingJobs()
  } catch (err: unknown) {
    console.error('[Reverie] Save image failed:', err)
    broadcastPort('debug', {
      id: crypto.randomUUID(),
      kind: 'debug.error',
      payload: { message: `Save image error: ${(err as Error).message}` },
    })
  } finally {
    clearBadge(tabId)
  }
}

async function handleSaveHighlight(tabId: number): Promise<void> {
  setBadgeCapturing(tabId)

  try {
    const extraction = await requestExtraction(tabId, { kind: 'extract.highlight' })
    if (!extraction) throw new Error('[Reverie] No text selected')
    const item = extractionToInsertItem(extraction)
    const { itemId, jobId } = await persistPhase1(item)
    notifyJobStatus({
      itemId,
      jobId,
      title: item.title,
      item_type: item.item_type,
      status: 'pending_embedding',
    })
    void dispatchPendingJobs()
  } catch (err: unknown) {
    console.error('[Reverie] Save highlight failed:', err)
    broadcastPort('debug', {
      id: crypto.randomUUID(),
      kind: 'debug.error',
      payload: { message: `Save highlight error: ${(err as Error).message}` },
    })
  } finally {
    clearBadge(tabId)
  }
}

async function handleCaptureScreenshot(tab: chrome.tabs.Tab): Promise<void> {
  if (tab.id === undefined || tab.windowId === undefined) return
  setBadgeCapturing(tab.id)

  try {
    // Capture the visible tab as a data URL
    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' })

    const metadata: ImageMetadata = {
      source_page_title: tab.title?.trim() || undefined,
      og_site_name: tab.url ? new URL(tab.url).hostname : undefined,
    }

    const item: InsertItem = {
      title: `Screenshot — ${tab.title?.trim() || tab.url || new Date().toISOString()}`,
      item_type: 'image',
      source_url: tab.url ?? null,
      // Store the data URL as the image reference in metadata; thumbnail generated in M5
      metadata_json: JSON.stringify({ ...metadata, screenshot_data_url: dataUrl }),
    }
    const { itemId, jobId } = await persistPhase1(item)
    notifyJobStatus({
      itemId,
      jobId,
      title: item.title,
      item_type: item.item_type,
      status: 'pending_embedding',
    })
    void dispatchPendingJobs()
  } finally {
    clearBadge(tab.id)
  }
}

// ─── Extraction → InsertItem mapping ─────────────────────────────────────────

function extractionToInsertItem(e: ExtractionResult): InsertItem {
  const base: InsertItem = {
    title: e.title,
    item_type: e.item_type,
    source_url: e.source_url,
    metadata_json: JSON.stringify(e.metadata),
  }

  switch (e.item_type) {
    case 'article':
      return {
        ...base,
        raw_html: e.raw_html,
        cleaned_html: e.cleaned_html,
        plain_text: e.plain_text,
      }
    case 'highlight':
      return { ...base, plain_text: e.plain_text }
    case 'video':
    case 'product':
    case 'recipe':
      return { ...base, plain_text: e.plain_text }
    case 'image':
      return { ...base, source_url: e.image_url }
    default:
      return base
  }
}

// ─── Message routing ──────────────────────────────────────────────────────────

// Kinds that the offscreen document handles. The SW forwards these after
// ensuring the offscreen document exists.
const OFFSCREEN_KINDS = new Set([
  'ping',
  'backend.detect',
  // M2 — storage layer
  'db.phase1.save',
  'db.items.insert',
  'db.items.get',
  'db.items.update',
  'db.items.listPending',
  'db.tags.upsert',
  'db.jobs.enqueue',
  'db.jobs.nextDue',
  'db.jobs.complete',
  'db.jobs.fail',
  'db.items.clear',
  'db.items.delete',
  // M4 — grid, pin, tags, focus
  'db.items.list',
  'db.items.listPinned',
  'db.items.setPinned',
  'db.items.addTag',
  'db.items.removeTag',
  'db.items.updatePlainText',
  'db.items.getTags',
  // M5 — CLIP inference
  'clip.load',
  'clip.status',
  'clip.encodeText',
  'clip.encodeImage',
  // M6 — Phase 2 job retry (panel-initiated)
  'db.jobs.retry',
  // M7 — Hybrid search
  'search.query',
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
    const result: Envelope = await chrome.runtime.sendMessage({
      ...message,
      target: 'offscreen',
    })

    // After a successful retry, kick off job processing immediately
    if (message.kind === 'db.jobs.retry' && result) {
      void dispatchPendingJobs()
    }

    return result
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

// ─── Job dispatcher (M6) ─────────────────────────────────────────────────────

/** Send a message directly to the offscreen document, bypassing routeMessage. */
async function callOffscreen(kind: string, payload: unknown): Promise<Envelope> {
  await ensureOffscreenDocument()
  return chrome.runtime.sendMessage({
    id: crypto.randomUUID(),
    kind,
    target: 'offscreen',
    payload,
  }) as Promise<Envelope>
}

let isDispatching = false

/**
 * Process all due jobs one at a time.
 * Handles startup recovery (orphaned pending items), then dispatches embed/reindex jobs.
 * Each job has a 30s timeout; on failure the job is backed off and retried later.
 */
export async function dispatchPendingJobs(): Promise<void> {
  if (isDispatching) return
  isDispatching = true

  try {
    // Startup recovery: re-enqueue items stuck in pending_embedding with no jobs row
    await callOffscreen('job.recoverOrphans', null).catch((e: Error) =>
      console.warn('[Reverie] recoverOrphans failed:', e)
    )

    while (true) {
      const jobsResp = await callOffscreen('db.jobs.nextDue', { limit: 1 })
      const jobs = jobsResp?.payload as Array<{
        id: number
        item_id: number
        kind: string
        attempts: number
      }>
      if (!jobs?.length) break

      const job = jobs[0]

      try {
        const result = await Promise.race<Envelope>([
          callOffscreen('job.execute', job),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('[Dispatcher] 30s timeout')), 30_000)
          ),
        ])

        const { itemId, item_type, title } = result?.payload as {
          itemId: number
          item_type: string
          title: string
        }
        broadcastPort('job-status', {
          id: crypto.randomUUID(),
          kind: 'job.status',
          payload: { itemId, jobId: job.id, title, item_type, status: 'indexed' },
        })
      } catch (err: unknown) {
        const errMsg = (err as Error).message
        console.error('[Reverie] Job', job.id, 'failed:', errMsg)
        await callOffscreen('db.jobs.fail', { id: job.id, error: errMsg }).catch(() => {})
        broadcastPort('job-status', {
          id: crypto.randomUUID(),
          kind: 'job.status',
          payload: {
            itemId: job.item_id,
            jobId: job.id,
            title: '',
            item_type: '',
            status: 'failed',
          },
        })
      }
    }
  } catch (err) {
    console.error('[Reverie] dispatchPendingJobs error:', err)
  } finally {
    isDispatching = false
  }
}

// Periodic alarm fires every minute to resume any stalled jobs after SW restart
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'reverie-job-dispatch') {
    void dispatchPendingJobs()
  }
})
