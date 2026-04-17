// HNSW vector index wrapper using hnswlib-wasm.
// Cosine distance, 512-dim embeddings.
// Persistence via hnswlib-wasm's IDBFS (Emscripten's IndexedDB filesystem).

import { loadHnswlib, waitForFileSystemInitalized, syncFileSystem } from 'hnswlib-wasm'
import type { HnswlibModule, HierarchicalNSW } from 'hnswlib-wasm'
import { DEFAULT_EMBEDDING_DIM } from '../shared/constants'

const HNSW_FILENAME = '/hnsw_index.bin'
const INITIAL_MAX_ELEMENTS = 10_000
const RESIZE_THRESHOLD = 0.9
const FLUSH_DEBOUNCE_MS = 10_000
const FLUSH_MUTATION_THRESHOLD = 50

let hnswModule: HnswlibModule | null = null
let index: HierarchicalNSW | null = null
let mutationCount = 0
let flushTimer: ReturnType<typeof setTimeout> | null = null
let initPromise: Promise<void> | null = null

async function getModule(): Promise<HnswlibModule> {
  if (hnswModule) return hnswModule
  hnswModule = await loadHnswlib('IDBFS')
  await waitForFileSystemInitalized()
  return hnswModule
}

export function initVectorIndex(embeddingDim = DEFAULT_EMBEDDING_DIM): Promise<void> {
  if (index?.isIndexInitialized()) return Promise.resolve()
  if (initPromise) return initPromise

  initPromise = (async () => {
    try {
      const lib = await getModule()
      // Pass empty autoSaveFilename — persist manually via writeIndex
      index = new lib.HierarchicalNSW('cosine', embeddingDim, '')

      const fileExists = lib.EmscriptenFileSystemManager.checkFileExists(HNSW_FILENAME)
      if (fileExists) {
        const loaded = await index.readIndex(HNSW_FILENAME, INITIAL_MAX_ELEMENTS * 2)
        if (!loaded) index.initIndex(INITIAL_MAX_ELEMENTS, 16, 200, 100)
      } else {
        index.initIndex(INITIAL_MAX_ELEMENTS, 16, 200, 100)
      }
    } finally {
      initPromise = null
    }
  })()

  return initPromise
}

export function addVector(itemId: number, embedding: Float32Array): void {
  if (!index?.isIndexInitialized()) throw new Error('[VectorIndex] Not initialized')

  const count = index.getCurrentCount()
  const max = index.getMaxElements()
  if (count >= max * RESIZE_THRESHOLD) {
    index.resizeIndex(max * 2)
  }

  index.addPoint(embedding, itemId, false)
  schedulePersist()
}

export function updateVector(itemId: number, embedding: Float32Array): void {
  if (!index?.isIndexInitialized()) throw new Error('[VectorIndex] Not initialized')

  const usedLabels = index.getUsedLabels()
  if (usedLabels.includes(itemId)) {
    index.markDelete(itemId)
  }

  const count = index.getCurrentCount()
  const max = index.getMaxElements()
  if (count >= max * RESIZE_THRESHOLD) {
    index.resizeIndex(max * 2)
  }

  // replaceDeleted: true lets the deleted slot be reused
  index.addPoint(embedding, itemId, true)
  schedulePersist()
}

export function searchVectors(embedding: Float32Array, k: number): number[] {
  if (!index?.isIndexInitialized()) return []
  const count = index.getCurrentCount()
  if (count === 0) return []
  const result = index.searchKnn(embedding, Math.min(k, count), undefined)
  return result.neighbors
}

export function getVectorCount(): number {
  return index?.getCurrentCount() ?? 0
}

export function isVectorIndexReady(): boolean {
  return index?.isIndexInitialized() ?? false
}

export async function persistVectorIndex(): Promise<void> {
  if (!index?.isIndexInitialized()) return
  await index.writeIndex(HNSW_FILENAME)
  await syncFileSystem('write')
}

function schedulePersist(): void {
  mutationCount++
  if (mutationCount >= FLUSH_MUTATION_THRESHOLD) {
    mutationCount = 0
    if (flushTimer) {
      clearTimeout(flushTimer)
      flushTimer = null
    }
    persistVectorIndex().catch((e: Error) => console.error('[VectorIndex] Flush failed:', e))
    return
  }
  if (flushTimer) clearTimeout(flushTimer)
  flushTimer = setTimeout(() => {
    mutationCount = 0
    flushTimer = null
    persistVectorIndex().catch((e: Error) => console.error('[VectorIndex] Flush failed:', e))
  }, FLUSH_DEBOUNCE_MS)
}
