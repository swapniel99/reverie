// Database client and repository layer for the offscreen document.
//
// DatabaseClient wraps the SQLite Web Worker with promise-based request/response.
// Repository exposes typed operations over the core tables (items, tags, jobs).
// All write paths that span multiple rows must use explicit transactions via
// the client.transaction() helper (enforces Architecture Constraint #2).

import type { WorkerRequest, WorkerResponse } from './sqlite-worker'

// ─── Types ────────────────────────────────────────────────────────────────────

export type ItemType = 'article' | 'image' | 'video' | 'product' | 'recipe' | 'highlight'
export type ItemStatus = 'pending_embedding' | 'indexed' | 'failed'
export type JobKind = 'embed' | 'reindex'

export type Item = {
  id: number
  title: string
  item_type: ItemType
  status: ItemStatus
  source_url: string | null
  raw_html: string | null
  cleaned_html: string | null
  plain_text: string | null
  embedding: Uint8Array | null
  embedding_model_version: string
  metadata_json: string | null
  tags_json: string | null
  thumbnail_blob_id: string | null
  created_at: number
  updated_at: number
  retry_count: number
}

/** Fields required to create a new item; id/status/embedding/timestamps are set automatically. */
export type InsertItem = {
  title: string
  item_type: ItemType
  source_url?: string | null
  raw_html?: string | null
  cleaned_html?: string | null
  plain_text?: string | null
  embedding_model_version?: string
  metadata_json?: string | null
  tags_json?: string | null
  thumbnail_blob_id?: string | null
}

export type Job = {
  id: number
  item_id: number
  kind: JobKind
  attempts: number
  next_run_at: number
  last_error: string | null
  created_at: number
}

// ─── DatabaseClient ───────────────────────────────────────────────────────────

type BindValue = string | number | bigint | null | Uint8Array

/**
 * Promise-based bridge to the SQLite Web Worker.
 * Each operation is correlated by a UUID; responses are dispatched to the
 * matching pending promise.
 */
export class DatabaseClient {
  private readonly worker: Worker
  private readonly pending = new Map<
    string,
    { resolve: (r: unknown) => void; reject: (e: Error) => void }
  >()
  private readyPromise: Promise<void>

  constructor() {
    this.worker = new Worker(new URL('./sqlite-worker.ts', import.meta.url), { type: 'module' })

    this.readyPromise = new Promise<void>((resolve, reject) => {
      // Fail fast if the worker script itself fails to load or parse.
      this.worker.addEventListener(
        'error',
        (event: ErrorEvent) => {
          reject(new Error(`[DB] Worker load error: ${event.message}`))
        },
        { once: true }
      )

      // Fail fast if init hangs — surface a clear error rather than a silent 30s timeout.
      const initTimeout = setTimeout(
        () =>
          reject(
            new Error(
              '[DB] SQLite worker init timed out (15 s). crossOriginIsolated may be false — check manifest COOP/COEP fields.'
            )
          ),
        15_000
      )

      const onReady = (event: MessageEvent<{ type?: string; message?: string }>) => {
        if (event.data.type === 'ready') {
          clearTimeout(initTimeout)
          this.worker.removeEventListener('message', onReady as EventListener)
          resolve()
        } else if (event.data.type === 'error') {
          clearTimeout(initTimeout)
          this.worker.removeEventListener('message', onReady as EventListener)
          reject(new Error(event.data.message ?? 'SQLite worker failed to initialize'))
        }
      }
      this.worker.addEventListener('message', onReady as EventListener)
    })

    this.worker.addEventListener('message', ((event: MessageEvent<WorkerResponse>) => {
      const data = event.data
      // Skip lifecycle messages (type: 'ready' | 'error') — handled above
      if (!('id' in data)) return

      const entry = this.pending.get(data.id)
      if (!entry) return
      this.pending.delete(data.id)

      if (data.ok) {
        entry.resolve(data.result)
      } else {
        entry.reject(new Error(data.error))
      }
    }) as EventListener)
  }

  /** Resolves once the worker has opened the DB and run migrations. */
  ready(): Promise<void> {
    return this.readyPromise
  }

  /** Execute SQL with no return value (DDL, INSERT, UPDATE, DELETE). */
  exec(sql: string, bind?: BindValue[]): Promise<void> {
    return this.send('exec', sql, bind) as Promise<void>
  }

  /** Execute SELECT and return rows as plain objects. */
  selectObjects<T = Record<string, unknown>>(sql: string, bind?: BindValue[]): Promise<T[]> {
    return this.send('selectObjects', sql, bind) as Promise<T[]>
  }

  /**
   * Execute INSERT (or UPDATE) and return the last inserted row id.
   * Uses SQLite's last_insert_rowid() — only meaningful after an INSERT.
   */
  run(sql: string, bind?: BindValue[]): Promise<number> {
    return this.send('run', sql, bind) as Promise<number>
  }

  /**
   * Run multiple operations inside a single SQLite transaction.
   * If any step throws, the transaction is rolled back and the error is re-thrown.
   * Satisfies Architecture Constraint #2 for multi-row writes.
   */
  async transaction<T>(fn: () => Promise<T>): Promise<T> {
    await this.exec('BEGIN')
    try {
      const result = await fn()
      await this.exec('COMMIT')
      return result
    } catch (err) {
      await this.exec('ROLLBACK')
      throw err
    }
  }

  private send(op: WorkerRequest['op'], sql: string, bind?: BindValue[]): Promise<unknown> {
    const id = crypto.randomUUID()
    const req: WorkerRequest = { id, op, sql, ...(bind && bind.length > 0 ? { bind } : {}) }
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.worker.postMessage(req)
    })
  }
}

// ─── Repository ───────────────────────────────────────────────────────────────

/**
 * High-level data access layer for the three core tables.
 * All multi-row writes use client.transaction() to ensure atomicity.
 */
export class Repository {
  constructor(private readonly client: DatabaseClient) {}

  // ── Items ──────────────────────────────────────────────────────────────────

  async insertItem(item: InsertItem): Promise<number> {
    const now = Date.now()
    return this.client.run(
      `INSERT INTO items
         (title, item_type, status, source_url, raw_html, cleaned_html, plain_text,
          embedding_model_version, metadata_json, tags_json, thumbnail_blob_id,
          created_at, updated_at)
       VALUES (?, ?, 'pending_embedding', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        item.title,
        item.item_type,
        item.source_url ?? null,
        item.raw_html ?? null,
        item.cleaned_html ?? null,
        item.plain_text ?? null,
        item.embedding_model_version ?? '',
        item.metadata_json ?? null,
        item.tags_json ?? null,
        item.thumbnail_blob_id ?? null,
        now,
        now,
      ]
    )
  }

  async getItem(id: number): Promise<Item | null> {
    const rows = await this.client.selectObjects<Item>('SELECT * FROM items WHERE id = ?', [id])
    return rows[0] ?? null
  }

  async listPendingItems(): Promise<Pick<Item, 'id' | 'title' | 'item_type'>[]> {
    return this.client.selectObjects<Pick<Item, 'id' | 'title' | 'item_type'>>(
      `SELECT i.id, i.title, i.item_type
         FROM items i
         JOIN jobs j ON j.item_id = i.id
        WHERE i.status = 'pending_embedding'
        ORDER BY i.created_at DESC`,
      []
    )
  }

  async updateItem(id: number, fields: Partial<Omit<Item, 'id' | 'created_at'>>): Promise<void> {
    const toSet = { ...fields, updated_at: Date.now() }
    const entries = Object.entries(toSet).filter(([, v]) => v !== undefined)
    if (entries.length === 0) return

    const setCols = entries.map(([col]) => `${col} = ?`).join(', ')
    const values: BindValue[] = entries.map(([, v]) => v as BindValue)
    values.push(id)

    await this.client.exec(`UPDATE items SET ${setCols} WHERE id = ?`, values)
  }

  // ── Tags ───────────────────────────────────────────────────────────────────

  async upsertTag(name: string): Promise<number> {
    await this.client.exec('INSERT OR IGNORE INTO tags (name) VALUES (?)', [name])
    const rows = await this.client.selectObjects<{ id: number }>(
      'SELECT id FROM tags WHERE name = ? COLLATE NOCASE',
      [name]
    )
    return rows[0].id
  }

  // ── Jobs ───────────────────────────────────────────────────────────────────

  async enqueueJob(itemId: number, kind: JobKind): Promise<number> {
    const now = Date.now()
    return this.client.run(
      `INSERT INTO jobs (item_id, kind, next_run_at, created_at) VALUES (?, ?, ?, ?)`,
      [itemId, kind, now, now]
    )
  }

  async nextDueJobs(limit = 10): Promise<Pick<Job, 'id' | 'item_id' | 'kind' | 'attempts'>[]> {
    const now = Date.now()
    return this.client.selectObjects(
      `SELECT id, item_id, kind, attempts
         FROM jobs
        WHERE next_run_at <= ? AND attempts < 5
        ORDER BY next_run_at
        LIMIT ?`,
      [now, limit]
    )
  }

  /**
   * Atomic Phase 1 write: insert an item + enqueue its embed job in one transaction.
   * Satisfies Architecture Constraint #2 — no partial state if the offscreen document
   * dies between the two writes.
   */
  async saveItemPhase1(item: InsertItem): Promise<{ itemId: number; jobId: number }> {
    return this.client.transaction(async () => {
      const itemId = await this.insertItem(item)
      const jobId = await this.enqueueJob(itemId, 'embed')
      return { itemId, jobId }
    })
  }

  async completeJob(id: number): Promise<void> {
    await this.client.exec('DELETE FROM jobs WHERE id = ?', [id])
  }

  async failJob(id: number, error: string): Promise<void> {
    // Read current attempts so we can compute exponential backoff in JS
    // (SQLite has no pow() function).
    const rows = await this.client.selectObjects<{ attempts: number }>(
      'SELECT attempts FROM jobs WHERE id = ?',
      [id]
    )
    if (rows.length === 0) return

    const attempts = rows[0].attempts + 1
    const backoffMs = Math.pow(2, attempts) * 1_000 // 2s, 4s, 8s, 16s, 32s
    const nextRunAt = Date.now() + backoffMs

    await this.client.exec(
      `UPDATE jobs SET attempts = ?, last_error = ?, next_run_at = ? WHERE id = ?`,
      [attempts, error, nextRunAt, id]
    )
  }

  /**
   * Wipe all items, jobs, tags, and item_tags from the database.
   * Useful for development/testing and the "Clear and empty" feature in M8.
   */
  async clearAll(): Promise<void> {
    await this.client.transaction(async () => {
      await this.client.exec('DELETE FROM items')
      await this.client.exec('DELETE FROM jobs')
      await this.client.exec('DELETE FROM tags')
      await this.client.exec('DELETE FROM item_tags')
    })
  }
}
