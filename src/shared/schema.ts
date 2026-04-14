// SQLite schema definitions and migration runner.
// Migrations are version-gated: each runs exactly once, inside a transaction.
// Idempotent across reloads because the version check skips already-applied migrations.

import {
  DEFAULT_MODEL_VERSION,
  DEFAULT_EMBEDDING_DIM,
  DEFAULT_QUANTIZATION,
  DEFAULT_TEXT_MAX_LENGTH,
  SCHEMA_META_KEYS,
} from './constants'

export type Migration = {
  version: number
  sql: string
}

// Minimal DB interface needed by the migration runner.
// Structurally satisfied by sqlite-wasm's oo1.DB / OpfsDb.
export interface DbDriver {
  exec(sql: string): void
  selectObjects<T = Record<string, unknown>>(sql: string, bind?: unknown[]): T[]
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    sql: `
CREATE TABLE items (
  id                      INTEGER PRIMARY KEY,
  title                   TEXT    NOT NULL,
  item_type               TEXT    NOT NULL
                          CHECK(item_type IN ('article','image','video','product','recipe','highlight')),
  status                  TEXT    NOT NULL DEFAULT 'pending_embedding'
                          CHECK(status IN ('pending_embedding','indexed','failed')),
  source_url              TEXT,
  raw_html                TEXT,
  cleaned_html            TEXT,
  plain_text              TEXT,
  embedding               BLOB,
  embedding_model_version TEXT    NOT NULL DEFAULT '',
  metadata_json           TEXT,
  tags_json               TEXT,
  thumbnail_blob_id       TEXT,
  created_at              INTEGER NOT NULL,
  updated_at              INTEGER NOT NULL,
  retry_count             INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE tags (
  id   INTEGER PRIMARY KEY,
  name TEXT    NOT NULL UNIQUE COLLATE NOCASE
);

CREATE TABLE item_tags (
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  tag_id  INTEGER NOT NULL REFERENCES tags(id)  ON DELETE CASCADE,
  PRIMARY KEY (item_id, tag_id)
);

CREATE TABLE jobs (
  id          INTEGER PRIMARY KEY,
  item_id     INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  kind        TEXT    NOT NULL CHECK(kind IN ('embed','reindex')),
  attempts    INTEGER NOT NULL DEFAULT 0,
  next_run_at INTEGER NOT NULL,
  last_error  TEXT,
  created_at  INTEGER NOT NULL
);

CREATE INDEX idx_jobs_next_run ON jobs(next_run_at) WHERE attempts < 5;
CREATE INDEX idx_items_status  ON items(status);
CREATE INDEX idx_items_type    ON items(item_type, created_at DESC);

INSERT OR IGNORE INTO schema_meta VALUES ('${SCHEMA_META_KEYS.CURRENT_MODEL_VERSION}', '${DEFAULT_MODEL_VERSION}');
INSERT OR IGNORE INTO schema_meta VALUES ('${SCHEMA_META_KEYS.EMBEDDING_DIM}',         '${String(DEFAULT_EMBEDDING_DIM)}');
INSERT OR IGNORE INTO schema_meta VALUES ('${SCHEMA_META_KEYS.QUANTIZATION}',          '${DEFAULT_QUANTIZATION}');
INSERT OR IGNORE INTO schema_meta VALUES ('${SCHEMA_META_KEYS.TEXT_MAX_LENGTH}',        '${String(DEFAULT_TEXT_MAX_LENGTH)}');
    `,
  },
  // M4: { version: 2, sql: `ALTER TABLE items ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0` }
]

/**
 * Run all pending migrations against the given database connection.
 * Safe to call on every startup — already-applied migrations are skipped.
 *
 * @param db - Any object satisfying the minimal DbDriver interface (e.g. sqlite-wasm OpfsDb).
 */
export function runMigrations(db: DbDriver): void {
  // Bootstrap: schema_meta must exist before we can read the current version.
  // Migration v1 also creates this table, but the IF NOT EXISTS here makes the
  // bootstrap step safe even if v1 has already run.
  db.exec(
    `CREATE TABLE IF NOT EXISTS schema_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  )

  const rows = db.selectObjects<{ value: string }>(
    `SELECT value FROM schema_meta WHERE key = 'schema_version'`,
  )
  const current = rows.length > 0 ? parseInt(rows[0].value, 10) : 0

  for (const migration of MIGRATIONS) {
    if (migration.version <= current) continue

    db.exec('BEGIN')
    try {
      db.exec(migration.sql)
      db.exec(
        `INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('schema_version', '${migration.version}')`,
      )
      db.exec('COMMIT')
    } catch (err) {
      db.exec('ROLLBACK')
      throw new Error(
        `[Reverie] Migration v${migration.version} failed: ${(err as Error).message}`,
      )
    }
  }
}
