// SQLite schema definitions and migration runner.
// Migrations are keyed by version number and applied in order.
// Implemented in M2 when SQLite Wasm is wired up.

export type Migration = {
  version: number
  sql: string
}

export const MIGRATIONS: Migration[] = [
  // M2: 0001_init — items, tags, item_tags, jobs, schema_meta
  // M4: 0002_pin  — items.pinned column for Top of Mind
]

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function runMigrations(_db: any): Promise<void> {
  // Implemented in M2.
}
