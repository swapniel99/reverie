// Dedicated Web Worker: SQLite Wasm with OPFS sync access handles.
//
// This worker is the only component that directly touches the SQLite database.
// It is spawned by DatabaseClient in db.ts and communicates via postMessage.
//
// Requires crossOriginIsolated = true in the offscreen document, which is ensured
// by the COOP/COEP headers injected by the service worker fetch handler.

import sqlite3InitModule from '@sqlite.org/sqlite-wasm'
import { runMigrations } from '../shared/schema'

// ─── Message types ────────────────────────────────────────────────────────────

export type SqlOp = 'exec' | 'selectObjects' | 'run'

export type WorkerRequest = {
  id: string
  op: SqlOp
  sql: string
  bind?: (string | number | bigint | null | Uint8Array)[]
}

type WorkerReadyMessage = { type: 'ready' }
type WorkerErrorMessage = { type: 'error'; message: string }
export type WorkerSuccessResponse = { id: string; ok: true; result: unknown }
export type WorkerFailureResponse = { id: string; ok: false; error: string }
export type WorkerResponse = WorkerSuccessResponse | WorkerFailureResponse

type OutboundMessage = WorkerReadyMessage | WorkerErrorMessage | WorkerResponse

// ─── Init ─────────────────────────────────────────────────────────────────────

type OO1DB = {
  exec(sql: string): void
  exec(opts: { sql: string; bind?: unknown[] }): void
  selectObjects<T = Record<string, unknown>>(sql: string, bind?: unknown[]): T[]
  selectValues(sql: string, bind?: unknown[]): unknown[]
  close(): void
}

let db: OO1DB | null = null

async function init(): Promise<void> {
  // Guard against crossOriginIsolated = false causing sqlite3InitModule to hang
  // waiting for SharedArrayBuffer features that will never be available.
  const sqlite3 = await Promise.race([
    sqlite3InitModule(),
    new Promise<never>((_, reject) =>
      setTimeout(
        () =>
          reject(
            new Error(
              '[SQLite Worker] sqlite3InitModule timed out. ' +
                'Ensure cross_origin_embedder_policy and cross_origin_opener_policy ' +
                'are set in manifest.config.ts.'
            )
          ),
        10_000
      )
    ),
  ])

  if (!('opfs' in sqlite3)) {
    throw new Error(
      '[SQLite Worker] OPFS unavailable — crossOriginIsolated is likely false. ' +
        'Check that the service worker fetch handler is injecting COOP/COEP headers on the offscreen document.'
    )
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db = new (sqlite3 as any).oo1.OpfsDb('/reverie/reverie.db') as OO1DB

  // SQLite does not enforce foreign keys by default — must be enabled per-connection.
  // Without this, ON DELETE CASCADE on item_tags.item_id never fires.
  db.exec('PRAGMA foreign_keys = ON')

  runMigrations({
    exec: (sql) => (db as OO1DB).exec(sql),
    selectObjects: (sql, bind) => (db as OO1DB).selectObjects(sql, bind),
  })

  postMessage({ type: 'ready' } satisfies WorkerReadyMessage)
}

// ─── Message handler ──────────────────────────────────────────────────────────

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const { id, op, sql, bind } = event.data

  if (!db) {
    postMessage({ id, ok: false, error: 'DB not ready' } satisfies WorkerFailureResponse)
    return
  }

  try {
    let result: unknown = null

    switch (op) {
      case 'exec':
        if (bind && bind.length > 0) {
          db.exec({ sql, bind })
        } else {
          db.exec(sql)
        }
        break

      case 'selectObjects':
        result = db.selectObjects(sql, bind)
        break

      case 'run': {
        // Execute INSERT/UPDATE and return the last inserted row id.
        if (bind && bind.length > 0) {
          db.exec({ sql, bind })
        } else {
          db.exec(sql)
        }
        const ids = db.selectValues('SELECT last_insert_rowid()')
        result = ids[0] ?? null
        break
      }
    }

    postMessage({ id, ok: true, result } satisfies WorkerSuccessResponse)
  } catch (err) {
    postMessage({
      id,
      ok: false,
      error: (err as Error).message,
    } satisfies WorkerFailureResponse)
  }
}

// ─── Boot ─────────────────────────────────────────────────────────────────────

init().catch((err: Error) => {
  console.error('[SQLite Worker]', err)
  postMessage({
    type: 'error',
    message: err.message,
  } satisfies WorkerErrorMessage as OutboundMessage)
})
