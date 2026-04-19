// Search pipeline benchmark — 10k synthetic items, p95 target < 150ms.
//
// Measures: vector search O(n·d) + RRF fusion + DB fetch (mocked).
// CLIP encoding is mocked (benchmarked separately in clip.bench.ts).

import { describe, bench, beforeAll, vi } from 'vitest'

// ── Mock transformers ──────────────────────────────────────────────────────────

vi.mock('@huggingface/transformers', () => {
  const mockNormalize = vi.fn().mockReturnValue({
    tolist: vi.fn().mockReturnValue([[...Array(512)].map(() => Math.random())]),
  })
  const makeModel = () =>
    vi.fn().mockResolvedValue({
      text_embeds: { normalize: mockNormalize },
      image_embeds: { normalize: mockNormalize },
    })
  return {
    AutoTokenizer: {
      from_pretrained: vi.fn().mockResolvedValue((_text: string) => ({ input_ids: [] })),
    },
    CLIPTextModelWithProjection: { from_pretrained: vi.fn().mockResolvedValue(makeModel()) },
    CLIPVisionModelWithProjection: { from_pretrained: vi.fn().mockResolvedValue(makeModel()) },
    RawImage: { read: vi.fn() },
    Tensor: vi.fn(),
    env: { backends: { onnx: { wasm: { numThreads: 1, wasmPaths: '' } } } },
  }
})

// ── Mock chrome globals ───────────────────────────────────────────────────────

vi.stubGlobal('chrome', { runtime: { getURL: () => '/' } })
const noopWritable = { write: () => Promise.resolve(), close: () => Promise.resolve() }
const noopFileHandle = { createWritable: () => Promise.resolve(noopWritable) }
const noopRoot = { getFileHandle: () => Promise.resolve(noopFileHandle) }
vi.stubGlobal('navigator', {
  gpu: undefined,
  storage: { getDirectory: () => Promise.resolve(noopRoot) },
})

import {
  bootstrapVectorIndex,
  searchVectors,
  initVectorIndex,
} from '../../src/offscreen/vector-index'
import { addDocument, searchDocuments } from '../../src/offscreen/text-index'
import { hybridSearch } from '../../src/offscreen/search'
import type { Repository } from '../../src/offscreen/db'
import type { GridItem } from '../../src/offscreen/db'
import { loadClip } from '../../src/offscreen/clip'

// ─── Helpers ──────────────────────────────────────────────────────────────────

const DIM = 512
const N = 10_000

function randomNormalizedVec(): Float32Array {
  const v = new Float32Array(DIM)
  let norm = 0
  for (let i = 0; i < DIM; i++) {
    v[i] = Math.random() * 2 - 1
    norm += v[i] * v[i]
  }
  norm = Math.sqrt(norm)
  for (let i = 0; i < DIM; i++) v[i] /= norm
  return v
}

function makeGridItem(id: number): GridItem {
  return {
    id,
    title: `Item ${id} — ${['article', 'technology', 'nature', 'food'][id % 4]}`,
    item_type: ['article', 'image', 'video', 'highlight'][id % 4] as GridItem['item_type'],
    status: 'indexed',
    pinned: 0,
    source_url: `https://example.com/item/${id}`,
    tags_json: id % 5 === 0 ? JSON.stringify(['tech', 'ai']) : null,
    thumbnail_blob_id: null,
    created_at: Date.now() - id * 1000,
    metadata_json: null,
  }
}

// ─── Setup ────────────────────────────────────────────────────────────────────

let allItems: GridItem[]
let queryVec: Float32Array

beforeAll(async () => {
  await loadClip()
  initVectorIndex(DIM)

  // Build synthetic 10k item corpus.
  const rows: Array<{ id: number; embedding: Uint8Array }> = []
  allItems = []
  for (let i = 1; i <= N; i++) {
    const vec = randomNormalizedVec()
    rows.push({ id: i, embedding: new Uint8Array(vec.buffer) })
    allItems.push(makeGridItem(i))
    addDocument(
      i,
      `Item ${i} topic`,
      `content about ${['technology', 'nature', 'food', 'travel'][i % 4]} item number ${i}`,
      []
    )
  }
  bootstrapVectorIndex(rows)

  queryVec = randomNormalizedVec()
})

// ─── Benchmarks ───────────────────────────────────────────────────────────────

describe('Vector search (10k items, 512 dims)', () => {
  bench('searchVectors k=50', () => {
    searchVectors(queryVec, 50)
  })
})

describe('Full-text search (10k items)', () => {
  bench('searchDocuments k=50', () => {
    searchDocuments('technology nature', 50)
  })
})

describe('Hybrid search (10k items)', () => {
  // Mock the Repository.fetchItemsByIds to avoid needing a real SQLite connection.
  const mockRepo = {
    fetchItemsByIds: (ids: number[]) => {
      return Promise.resolve(ids.flatMap((id) => (id <= N ? [allItems[id - 1]] : [])))
    },
  } as unknown as Repository

  bench('hybridSearch — semantic query', async () => {
    await hybridSearch('technology and AI trends', mockRepo, {})
  })

  bench('hybridSearch — keyword query', async () => {
    await hybridSearch('nature food', mockRepo, {})
  })

  bench('hybridSearch — with item_type filter', async () => {
    await hybridSearch('technology item', mockRepo, { item_type: 'article' })
  })
})
