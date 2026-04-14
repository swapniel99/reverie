import { describe, it, expect, vi } from 'vitest'
import { runMigrations, MIGRATIONS } from '../../src/shared/schema'
import type { DbDriver } from '../../src/shared/schema'
import {
  DEFAULT_MODEL_VERSION,
  DEFAULT_EMBEDDING_DIM,
  DEFAULT_QUANTIZATION,
  DEFAULT_TEXT_MAX_LENGTH,
  SCHEMA_META_KEYS,
} from '../../src/shared/constants'

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Build a mock DbDriver that tracks executed SQL and returns configurable rows. */
function makeDb(initialVersion?: number): {
  db: DbDriver
  execCalls: string[]
} {
  const execCalls: string[] = []

  const db = {
    exec: vi.fn((sql: string) => {
      execCalls.push(sql.trim())
    }),
    selectObjects: vi.fn(<T = Record<string, unknown>>(sql: string, _bind?: unknown[]): T[] => {
      // Return the current schema_version if asked
      if (sql.includes("key = 'schema_version'")) {
        if (initialVersion === undefined) return [] as T[]
        return [{ value: String(initialVersion) }] as T[]
      }
      return [] as T[]
    }),
  } as DbDriver

  return { db, execCalls }
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('runMigrations', () => {
  it('bootstraps schema_meta table before reading the version', () => {
    const { db, execCalls } = makeDb()
    runMigrations(db)
    expect(execCalls[0]).toContain('CREATE TABLE IF NOT EXISTS schema_meta')
  })

  it('applies migration v1 on a fresh database (no schema_version row)', () => {
    const { db, execCalls } = makeDb()
    runMigrations(db)

    const applied = execCalls.some((s) => s.includes('CREATE TABLE items'))
    expect(applied).toBe(true)
  })

  it('wraps each migration in a transaction (BEGIN / COMMIT)', () => {
    const { db, execCalls } = makeDb()
    runMigrations(db)

    expect(execCalls).toContain('BEGIN')
    expect(execCalls).toContain('COMMIT')
  })

  it('updates schema_version in schema_meta after applying a migration', () => {
    const { db, execCalls } = makeDb()
    runMigrations(db)

    const versionUpdate = execCalls.find(
      (s) =>
        s.includes('schema_version') &&
        s.includes(String(MIGRATIONS[MIGRATIONS.length - 1].version))
    )
    expect(versionUpdate).toBeTruthy()
  })

  it('skips already-applied migrations (idempotent on reload)', () => {
    const latestVersion = MIGRATIONS[MIGRATIONS.length - 1].version
    const { db, execCalls } = makeDb(latestVersion)
    runMigrations(db)

    // No migration SQL should have been executed — only the bootstrap CREATE and the SELECT
    const appliedMigration = execCalls.some((s) => s.includes('CREATE TABLE items'))
    expect(appliedMigration).toBe(false)
  })

  it('seeds schema_meta with model constants in migration v1', () => {
    const { db, execCalls } = makeDb()
    runMigrations(db)

    const allSql = execCalls.join('\n')
    expect(allSql).toContain(SCHEMA_META_KEYS.CURRENT_MODEL_VERSION)
    expect(allSql).toContain(DEFAULT_MODEL_VERSION)
    expect(allSql).toContain(SCHEMA_META_KEYS.EMBEDDING_DIM)
    expect(allSql).toContain(String(DEFAULT_EMBEDDING_DIM))
    expect(allSql).toContain(SCHEMA_META_KEYS.QUANTIZATION)
    expect(allSql).toContain(DEFAULT_QUANTIZATION)
    expect(allSql).toContain(SCHEMA_META_KEYS.TEXT_MAX_LENGTH)
    expect(allSql).toContain(String(DEFAULT_TEXT_MAX_LENGTH))
  })

  it('rolls back and rethrows on migration failure', () => {
    const { db, execCalls } = makeDb()
    ;(db.exec as ReturnType<typeof vi.fn>).mockImplementation((sql: string) => {
      execCalls.push(sql.trim())
      if (sql.includes('CREATE TABLE items')) {
        throw new Error('disk full')
      }
    })

    expect(() => runMigrations(db)).toThrow('[Reverie] Migration v1 failed: disk full')
    expect(execCalls).toContain('ROLLBACK')
  })

  it('does not COMMIT after a failed migration', () => {
    const { db, execCalls } = makeDb()
    ;(db.exec as ReturnType<typeof vi.fn>).mockImplementation((sql: string) => {
      execCalls.push(sql.trim())
      if (sql.includes('CREATE TABLE items')) throw new Error('oops')
    })

    try {
      runMigrations(db)
    } catch {
      // expected
    }

    // ROLLBACK must appear; COMMIT must not appear after the failing BEGIN
    const beginIdx = execCalls.indexOf('BEGIN')
    const rollbackIdx = execCalls.indexOf('ROLLBACK')
    const commitIdx = execCalls.indexOf('COMMIT')

    expect(rollbackIdx).toBeGreaterThan(beginIdx)
    // COMMIT should not appear after this BEGIN at all
    expect(commitIdx === -1 || commitIdx < beginIdx).toBe(true)
  })
})
