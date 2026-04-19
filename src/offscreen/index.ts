// Offscreen document: single compute host for SQLite Wasm, HNSW, FlexSearch, and CLIP.
// Created programmatically by the service worker — NOT declared in the manifest.
// All inference, ranking, and index mutation happens here. Implemented across M2–M6.
//
// IMPORTANT: startup code here must be idempotent — this document is torn down after
// 5 minutes of idle and re-created on the next job or query.

import type { Envelope } from '../shared/envelope'
import { DatabaseClient, Repository } from './db'
import type { InsertItem, ListItemOptions } from './db'
import { loadClip, encodeText, encodeImage, getBackend, isLoaded } from './clip'
import { executeJob, type JobRow } from './job-executor'
import { bootstrapVectorIndex, removeVector } from './vector-index'
import { removeDocument } from './text-index'
import { hybridSearch, type SearchFilters } from './search'

// ─── Item update helper ───────────────────────────────────────────────────────

export async function applyItemUpdate(
  itemId: number,
  fields: Parameters<Repository['updateItem']>[1],
  repo: Repository,
  dbClient: DatabaseClient
): Promise<void> {
  if ('title' in fields || 'plain_text' in fields) {
    await dbClient.transaction(async () => {
      const rows = await dbClient.selectObjects<{ status: string }>(
        'SELECT status FROM items WHERE id = ?',
        [itemId]
      )
      await repo.updateItem(itemId, fields)
      if (rows[0]?.status === 'indexed' && !('status' in fields)) {
        const existing = await dbClient.selectObjects<{ id: number }>(
          `SELECT id FROM jobs WHERE item_id = ? AND kind = 'reindex'`,
          [itemId]
        )
        if (existing.length === 0) {
          await repo.enqueueJob(itemId, 'reindex')
        }
      }
    })
  } else {
    await repo.updateItem(itemId, fields)
  }
}

// ─── Database initialisation ──────────────────────────────────────────────────

const dbClient = new DatabaseClient()
const repo = new Repository(dbClient)

// Wait for the SQLite worker to open the DB and run migrations before handling
// any db.* messages. The promise is awaited in handleMessage for those kinds.
const dbReady = dbClient.ready()

dbReady
  .then(async () => {
    const rows = await repo.loadIndexedEmbeddings()
    bootstrapVectorIndex(rows)
  })
  .catch((err: Error) => {
    console.error('[Offscreen] DB init failed:', err)
  })

// ─── Message router ───────────────────────────────────────────────────────────

// Handle one-shot messages
chrome.runtime.onMessage.addListener((message: Envelope, _sender, sendResponse) => {
  // Only handle messages explicitly routed to the offscreen document.
  if (message.target !== 'offscreen') return false

  handleMessage(message)
    .then(sendResponse)
    .catch((err: Error) =>
      sendResponse({ id: message.id, kind: 'error', payload: { message: err.message } })
    )
  return true // keep the channel open for async responses
})

// Handle persistent port connections (for operations that survive service worker suspension)
chrome.runtime.onConnect.addListener((port) => {
  if (port.name === 'offscreen-persist') {
    port.onMessage.addListener(async (message: Envelope) => {
      try {
        await dbReady
        const response = await handleMessage(message as Envelope)
        port.postMessage({ ok: true, result: response.payload })
      } catch (err: unknown) {
        console.error('[Offscreen] Port message handler error:', err)
        port.postMessage({ ok: false, error: (err as Error).message })
      }
    })
    return
  }

  // 'clip-download' port: caller sends { modelVersion? } and receives progress events.
  if (port.name === 'clip-download') {
    port.onMessage.addListener(async (message: { modelVersion?: string }) => {
      try {
        await loadClip({
          modelVersion: message.modelVersion,
          onProgress: (event) => {
            try {
              port.postMessage({ ok: true, progress: event })
            } catch {
              // Port may have been disconnected by the caller.
            }
          },
        })
        port.postMessage({ ok: true, done: true, backend: getBackend() })
      } catch (err: unknown) {
        port.postMessage({ ok: false, error: (err as Error).message })
      }
    })
  }
})

async function handleMessage(message: Envelope): Promise<Envelope> {
  switch (message.kind) {
    case 'ping':
      return { id: message.id, kind: 'pong', payload: null }

    case 'backend.detect':
      return { id: message.id, kind: 'backend.detect.response', payload: await detectBackend() }

    // ── Storage ───────────────────────────────────────────────────────────────

    case 'db.items.insert': {
      await dbReady
      const id = await repo.insertItem(message.payload as InsertItem)
      return { id: message.id, kind: 'db.items.insert.response', payload: { id } }
    }

    case 'db.items.get': {
      await dbReady
      const { id: itemId } = message.payload as { id: number }
      const item = await repo.getItem(itemId)
      return { id: message.id, kind: 'db.items.get.response', payload: item }
    }

    case 'db.items.listPending': {
      await dbReady
      const items = await repo.listPendingItems()
      return { id: message.id, kind: 'db.items.listPending.response', payload: items }
    }

    case 'db.items.update': {
      await dbReady
      const { id: itemId, fields } = message.payload as {
        id: number
        fields: Parameters<Repository['updateItem']>[1]
      }
      await applyItemUpdate(itemId, fields, repo, dbClient)
      return { id: message.id, kind: 'db.items.update.response', payload: null }
    }

    case 'db.tags.upsert': {
      await dbReady
      const { name } = message.payload as { name: string }
      const tagId = await repo.upsertTag(name)
      return { id: message.id, kind: 'db.tags.upsert.response', payload: { id: tagId } }
    }

    case 'db.phase1.save': {
      await dbReady
      const result = await repo.saveItemPhase1(message.payload as InsertItem)
      return { id: message.id, kind: 'db.phase1.save.response', payload: result }
    }

    case 'db.jobs.enqueue': {
      await dbReady
      const { itemId, kind } = message.payload as {
        itemId: number
        kind: Parameters<Repository['enqueueJob']>[1]
      }
      const jobId = await repo.enqueueJob(itemId, kind)
      return { id: message.id, kind: 'db.jobs.enqueue.response', payload: { id: jobId } }
    }

    case 'db.jobs.nextDue': {
      await dbReady
      const { limit } = (message.payload ?? {}) as { limit?: number }
      const jobs = await repo.nextDueJobs(limit)
      return { id: message.id, kind: 'db.jobs.nextDue.response', payload: jobs }
    }

    case 'db.jobs.complete': {
      await dbReady
      const { id: jobId } = message.payload as { id: number }
      await repo.completeJob(jobId)
      return { id: message.id, kind: 'db.jobs.complete.response', payload: null }
    }

    case 'db.jobs.fail': {
      await dbReady
      const { id: jobId, error } = message.payload as { id: number; error: string }
      await repo.failJob(jobId, error)
      return { id: message.id, kind: 'db.jobs.fail.response', payload: null }
    }

    case 'db.items.clear': {
      await dbReady
      await repo.clearAll()
      return { id: message.id, kind: 'db.items.clear.response', payload: null }
    }

    case 'db.items.delete': {
      await dbReady
      const { id: itemId } = message.payload as { id: number }
      await repo.deleteItem(itemId)
      removeVector(itemId)
      removeDocument(itemId)
      return { id: message.id, kind: 'db.items.delete.response', payload: null }
    }

    // ── M4 — Grid, pin, tags, focus ─────────────────────────────────────────

    case 'db.items.list': {
      await dbReady
      const opts = (message.payload ?? {}) as ListItemOptions
      const items = await repo.listItems(opts)
      return { id: message.id, kind: 'db.items.list.response', payload: items }
    }

    case 'db.items.listPinned': {
      await dbReady
      const items = await repo.listPinnedItems()
      return { id: message.id, kind: 'db.items.listPinned.response', payload: items }
    }

    case 'db.items.setPinned': {
      await dbReady
      const { id: itemId, pinned } = message.payload as { id: number; pinned: boolean }
      await repo.setPinned(itemId, pinned)
      return { id: message.id, kind: 'db.items.setPinned.response', payload: null }
    }

    case 'db.items.addTag': {
      await dbReady
      const { itemId, tagName } = message.payload as { itemId: number; tagName: string }
      await repo.addItemTag(itemId, tagName)
      return { id: message.id, kind: 'db.items.addTag.response', payload: null }
    }

    case 'db.items.removeTag': {
      await dbReady
      const { itemId, tagName } = message.payload as { itemId: number; tagName: string }
      await repo.removeItemTag(itemId, tagName)
      return { id: message.id, kind: 'db.items.removeTag.response', payload: null }
    }

    case 'db.items.updatePlainText': {
      await dbReady
      const { id: itemId, text } = message.payload as { id: number; text: string }
      await repo.updatePlainText(itemId, text)
      return { id: message.id, kind: 'db.items.updatePlainText.response', payload: null }
    }

    case 'db.items.getTags': {
      await dbReady
      const { id: itemId } = message.payload as { id: number }
      const tags = await repo.getItemTags(itemId)
      return { id: message.id, kind: 'db.items.getTags.response', payload: tags }
    }

    // ── M5 — CLIP inference ───────────────────────────────────────────────────

    case 'clip.load': {
      const { modelVersion } = (message.payload ?? {}) as { modelVersion?: string }
      await loadClip({ modelVersion })
      return { id: message.id, kind: 'clip.load.response', payload: { backend: getBackend() } }
    }

    case 'clip.status': {
      return {
        id: message.id,
        kind: 'clip.status.response',
        payload: { loaded: isLoaded(), backend: getBackend() },
      }
    }

    case 'clip.encodeText': {
      const { text, maxLength } = message.payload as { text: string; maxLength?: number }
      const embedding = await encodeText(text, maxLength)
      return {
        id: message.id,
        kind: 'clip.encodeText.response',
        payload: { embedding: Array.from(embedding) },
      }
    }

    case 'clip.encodeImage': {
      const { imageUrl } = message.payload as { imageUrl: string }
      const embedding = await encodeImage(imageUrl)
      return {
        id: message.id,
        kind: 'clip.encodeImage.response',
        payload: { embedding: Array.from(embedding) },
      }
    }

    // ── M6 — Phase 2 job execution ────────────────────────────────────────────

    case 'job.execute': {
      await dbReady
      const job = message.payload as JobRow
      const result = await executeJob(job, repo, dbClient)
      return { id: message.id, kind: 'job.execute.response', payload: result }
    }

    case 'job.recoverOrphans': {
      await dbReady
      const orphans = await repo.listOrphanedPendingItems()
      for (const item of orphans) {
        await repo.enqueueJob(item.id, 'embed')
      }
      return {
        id: message.id,
        kind: 'job.recoverOrphans.response',
        payload: { recovered: orphans.length },
      }
    }

    case 'db.jobs.retry': {
      await dbReady
      const { itemId } = message.payload as { itemId: number }
      const jobId = await repo.retryFailedItem(itemId)
      return { id: message.id, kind: 'db.jobs.retry.response', payload: { jobId } }
    }

    // ── M7 — Hybrid search ────────────────────────────────────────────────────

    case 'search.query': {
      await dbReady
      const { query, filters, requestId } = message.payload as {
        query: string
        filters: SearchFilters
        requestId: string
      }
      const results = await hybridSearch(query, repo, filters)
      return { id: message.id, kind: 'search.query.response', payload: { results, requestId } }
    }

    default:
      throw new Error(`[Reverie] Offscreen: unknown message kind "${message.kind}"`)
  }
}

// ─── Backend detection ────────────────────────────────────────────────────────

type BackendInfo = {
  backend: 'webgpu' | 'wasm-threads' | 'wasm'
  crossOriginIsolated: boolean
}

async function detectBackend(): Promise<BackendInfo> {
  const isolated = crossOriginIsolated

  if ('gpu' in navigator) {
    try {
      const gpu = navigator.gpu as { requestAdapter(): Promise<unknown> }
      const adapter = await gpu.requestAdapter()
      if (adapter !== null) return { backend: 'webgpu', crossOriginIsolated: isolated }
    } catch {
      // WebGPU not available or adapter request failed.
    }
  }

  if (isolated && typeof SharedArrayBuffer !== 'undefined') {
    return { backend: 'wasm-threads', crossOriginIsolated: isolated }
  }

  return { backend: 'wasm', crossOriginIsolated: isolated }
}
