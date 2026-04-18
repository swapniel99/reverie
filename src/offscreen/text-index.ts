// FlexSearch full-text index wrapper.
// Indexes title + plain_text + tags for keyword search.
// Persisted to OPFS as a JSON blob (async file API, not sync handles).

import { Document } from 'flexsearch'

const OPFS_FILENAME = 'flexsearch_index.json'
const FLUSH_DEBOUNCE_MS = 10_000
const FLUSH_MUTATION_THRESHOLD = 50

type FlexDoc = { id: number; title: string; body: string }

let flexIndex: Document<FlexDoc> | null = null
let mutationCount = 0
let flushTimer: ReturnType<typeof setTimeout> | null = null

function getIndex(): Document<FlexDoc> {
  if (!flexIndex) {
    flexIndex = new Document<FlexDoc>({
      id: 'id',
      index: [
        { field: 'title', tokenize: 'forward' },
        { field: 'body', tokenize: 'strict' },
      ],
    })
  }
  return flexIndex
}

export async function loadTextIndex(): Promise<void> {
  try {
    const root = await navigator.storage.getDirectory()
    const fileHandle = await root.getFileHandle(OPFS_FILENAME)
    const file = await fileHandle.getFile()
    const text = await file.text()
    const data = JSON.parse(text) as Record<string, string>
    const idx = getIndex()
    for (const [key, value] of Object.entries(data)) {
      if (value) idx.import(key, value)
    }
  } catch {
    // No persisted index — start fresh
  }
}

export function addDocument(id: number, title: string, body: string, tags: string[]): void {
  const combined = tags.length > 0 ? `${body} ${tags.join(' ')}` : body
  getIndex().add(id, { id, title, body: combined })
  schedulePersist()
}

export function updateDocument(id: number, title: string, body: string, tags: string[]): void {
  const combined = tags.length > 0 ? `${body} ${tags.join(' ')}` : body
  getIndex().update(id, { id, title, body: combined })
  schedulePersist()
}

export function removeDocument(id: number): void {
  getIndex().remove(id)
  schedulePersist()
}

export function searchDocuments(query: string, limit = 50): number[] {
  const results = getIndex().search(query, { limit })
  const ids = new Set<number>()
  for (const fieldResult of results) {
    for (const id of fieldResult.result) {
      ids.add(id as number)
    }
  }
  return Array.from(ids)
}

export async function persistTextIndex(): Promise<void> {
  const data: Record<string, string> = {}
  getIndex().export((key: string, value: string) => {
    if (value != null) data[key] = value
  })

  try {
    const root = await navigator.storage.getDirectory()
    const fileHandle = await root.getFileHandle(OPFS_FILENAME, { create: true })
    const writable = await fileHandle.createWritable()
    await writable.write(JSON.stringify(data))
    await writable.close()
  } catch (err) {
    console.error('[TextIndex] Failed to persist:', err)
  }
}

function schedulePersist(): void {
  mutationCount++
  if (mutationCount >= FLUSH_MUTATION_THRESHOLD) {
    mutationCount = 0
    if (flushTimer) {
      clearTimeout(flushTimer)
      flushTimer = null
    }
    persistTextIndex().catch((e: Error) => console.error('[TextIndex] Flush failed:', e))
    return
  }
  if (flushTimer) clearTimeout(flushTimer)
  flushTimer = setTimeout(() => {
    mutationCount = 0
    flushTimer = null
    persistTextIndex().catch((e: Error) => console.error('[TextIndex] Flush failed:', e))
  }, FLUSH_DEBOUNCE_MS)
}
