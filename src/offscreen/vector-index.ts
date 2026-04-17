// Flat (brute-force) vector index for cosine similarity search.
//
// CLIP embeddings are L2-normalized, so cosine similarity == dot product.
// Search time: O(n·d). At 10k items × 512 dims ≈ 5–15ms on CPU — within the 150ms budget.
//
// Source of truth: SQLite items.embedding column.
// This in-memory store is rebuilt from SQLite on each offscreen wake-up via
// bootstrapVectorIndex(). No separate OPFS persistence needed.
//
// ── WebGPU upgrade path ──────────────────────────────────────────────────────
// When the corpus grows beyond ~50k items the CPU dot-product loop will approach
// the 150ms p95 budget. To upgrade:
//   1. Request a GPUDevice (reuse the one from clip.ts if available).
//   2. Upload the embedding matrix as a GPUBuffer (N × 512 × 4 bytes).
//   3. Dispatch a compute shader: each workgroup computes one dot-product row.
//   4. Read back the score buffer, partial-sort for top-k on CPU.
//   5. Keep a "dirty" flag; re-upload the buffer lazily after mutations.
//   6. Fall back to this CPU path when WebGPU is unavailable.
// The public API (addVector / updateVector / searchVectors) stays identical,
// so the swap is a drop-in replacement inside this file.

import { DEFAULT_EMBEDDING_DIM } from '../shared/constants'

// ─── State ────────────────────────────────────────────────────────────────────

const store = new Map<number, Float32Array>()
let dim = DEFAULT_EMBEDDING_DIM
let ready = false

// ─── Lifecycle ────────────────────────────────────────────────────────────────

export function initVectorIndex(embeddingDim = DEFAULT_EMBEDDING_DIM): Promise<void> {
  dim = embeddingDim
  ready = true
  return Promise.resolve()
}

/**
 * Bulk-load indexed embeddings from SQLite rows on offscreen startup.
 * Call once after dbReady resolves; addVector/updateVector maintain the store thereafter.
 */
export function bootstrapVectorIndex(rows: Array<{ id: number; embedding: Uint8Array }>): void {
  for (const row of rows) {
    store.set(row.id, uint8ToFloat32(row.embedding))
  }
  ready = true
}

// ─── Mutations ────────────────────────────────────────────────────────────────

export function addVector(itemId: number, embedding: Float32Array): void {
  store.set(itemId, embedding)
}

export function updateVector(itemId: number, embedding: Float32Array): void {
  store.set(itemId, embedding)
}

export function removeVector(itemId: number): void {
  store.delete(itemId)
}

// ─── Search ───────────────────────────────────────────────────────────────────

/**
 * Return the ids of the k nearest neighbors by cosine similarity.
 * Embeddings must be L2-normalized (CLIP output is always normalized).
 */
export function searchVectors(embedding: Float32Array, k: number): number[] {
  if (store.size === 0) return []
  const actualK = Math.min(k, store.size)

  // Compute all dot products, then partial-sort to find top-k.
  const scores: Array<[number, number]> = new Array(store.size)
  let i = 0
  for (const [id, vec] of store) {
    scores[i++] = [id, dotProduct(embedding, vec, dim)]
  }
  scores.sort((a, b) => b[1] - a[1])
  return scores.slice(0, actualK).map(([id]) => id)
}

// ─── Introspection ────────────────────────────────────────────────────────────

export function getVectorCount(): number {
  return store.size
}

export function isVectorIndexReady(): boolean {
  return ready
}

// No-op: embeddings are durably stored in SQLite.
// The store is rebuilt from SQLite on each offscreen document wake-up.
export async function persistVectorIndex(): Promise<void> {}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function dotProduct(a: Float32Array, b: Float32Array, length: number): number {
  let sum = 0
  for (let i = 0; i < length; i++) sum += a[i] * b[i]
  return sum
}

function uint8ToFloat32(bytes: Uint8Array): Float32Array {
  // Copy into a fresh aligned buffer to avoid byteOffset alignment issues.
  const buf = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(buf).set(bytes)
  return new Float32Array(buf)
}
