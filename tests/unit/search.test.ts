import { describe, it, expect, vi, beforeEach } from 'vitest'
import { hybridSearch } from '../../src/offscreen/search'
import type { GridItem, Repository } from '../../src/offscreen/db'

// ─── Mocks ────────────────────────────────────────────────────────────────────

vi.mock('../../src/offscreen/clip', () => ({
  loadClip: vi.fn().mockResolvedValue(undefined),
  encodeText: vi.fn().mockResolvedValue(new Float32Array(512).fill(0.1)),
  isLoaded: vi.fn().mockReturnValue(true),
}))

vi.mock('../../src/offscreen/vector-index', () => ({
  searchVectors: vi.fn().mockReturnValue([]),
}))

vi.mock('../../src/offscreen/text-index', () => ({
  searchDocuments: vi.fn().mockReturnValue([]),
}))

import { searchVectors } from '../../src/offscreen/vector-index'
import { searchDocuments } from '../../src/offscreen/text-index'
import { isLoaded, loadClip } from '../../src/offscreen/clip'

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeItem(overrides: Partial<GridItem> = {}): GridItem {
  return {
    id: 1,
    title: 'Test item',
    item_type: 'article',
    status: 'indexed',
    pinned: 0,
    source_url: 'https://example.com',
    tags_json: null,
    thumbnail_blob_id: null,
    created_at: Date.now(),
    metadata_json: null,
    ...overrides,
  }
}

function makeRepo(items: GridItem[]): Repository {
  return {
    fetchItemsByIds: vi
      .fn()
      .mockImplementation((ids: number[]) =>
        Promise.resolve(ids.flatMap((id) => items.filter((i) => i.id === id)))
      ),
  } as unknown as Repository
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('hybridSearch — RRF ranking', () => {
  beforeEach(() => {
    vi.mocked(searchVectors).mockReturnValue([])
    vi.mocked(searchDocuments).mockReturnValue([])
  })

  it('returns empty for blank query', async () => {
    const repo = makeRepo([])
    expect(await hybridSearch('', repo)).toEqual([])
    expect(await hybridSearch('   ', repo)).toEqual([])
  })

  it('item in both vector+text ranks above item in one only', async () => {
    const itemA = makeItem({ id: 1, title: 'A' }) // both lists
    const itemB = makeItem({ id: 2, title: 'B' }) // vector only
    const itemC = makeItem({ id: 3, title: 'C' }) // text only

    vi.mocked(searchVectors).mockReturnValue([1, 2])
    vi.mocked(searchDocuments).mockReturnValue([1, 3])

    const repo = makeRepo([itemA, itemB, itemC])
    const results = await hybridSearch('query', repo)

    expect(results[0].id).toBe(1) // dual-list → highest score
    expect(results[0].searchScore).toBeGreaterThan(results[1].searchScore)
    expect(results[0].searchScore).toBeGreaterThan(results[2].searchScore)
  })

  it('earlier rank in list produces higher RRF score', async () => {
    const itemA = makeItem({ id: 1 })
    const itemB = makeItem({ id: 2 })

    // A at rank 0, B at rank 1 — same list
    vi.mocked(searchVectors).mockReturnValue([1, 2])
    vi.mocked(searchDocuments).mockReturnValue([])

    const repo = makeRepo([itemA, itemB])
    const results = await hybridSearch('query', repo)

    expect(results[0].id).toBe(1)
    expect(results[0].searchScore).toBeGreaterThan(results[1].searchScore)
  })

  it('attaches searchScore to each result', async () => {
    const item = makeItem({ id: 1 })
    vi.mocked(searchDocuments).mockReturnValue([1])

    const repo = makeRepo([item])
    const results = await hybridSearch('query', repo)

    expect(results[0]).toHaveProperty('searchScore')
    expect(results[0].searchScore).toBeGreaterThan(0)
  })

  it('respects limit param', async () => {
    const items = Array.from({ length: 10 }, (_, i) => makeItem({ id: i + 1 }))
    vi.mocked(searchDocuments).mockReturnValue(items.map((i) => i.id))

    const repo = makeRepo(items)
    const results = await hybridSearch('query', repo, {}, 3)

    expect(results).toHaveLength(3)
  })
})

describe('hybridSearch — filters', () => {
  beforeEach(() => {
    vi.mocked(searchVectors).mockReturnValue([])
    vi.mocked(searchDocuments).mockReturnValue([])
  })

  it('item_type filter excludes non-matching types', async () => {
    const article = makeItem({ id: 1, item_type: 'article' })
    const image = makeItem({ id: 2, item_type: 'image' })

    vi.mocked(searchDocuments).mockReturnValue([1, 2])
    const repo = makeRepo([article, image])

    const results = await hybridSearch('query', repo, { item_type: 'article' })
    expect(results.map((r) => r.id)).toEqual([1])
  })

  it('since filter excludes items older than cutoff', async () => {
    const now = Date.now()
    const fresh = makeItem({ id: 1, created_at: now - 1000 })
    const old = makeItem({ id: 2, created_at: now - 100_000 })

    vi.mocked(searchDocuments).mockReturnValue([1, 2])
    const repo = makeRepo([fresh, old])

    const results = await hybridSearch('query', repo, { since: now - 5000 })
    expect(results.map((r) => r.id)).toEqual([1])
  })

  it('until filter excludes items newer than cutoff', async () => {
    const now = Date.now()
    const fresh = makeItem({ id: 1, created_at: now })
    const old = makeItem({ id: 2, created_at: now - 100_000 })

    vi.mocked(searchDocuments).mockReturnValue([1, 2])
    const repo = makeRepo([fresh, old])

    const results = await hybridSearch('query', repo, { until: now - 5000 })
    expect(results.map((r) => r.id)).toEqual([2])
  })

  it('tags filter requires all specified tags', async () => {
    const both = makeItem({ id: 1, tags_json: JSON.stringify(['ai', 'tech']) })
    const one = makeItem({ id: 2, tags_json: JSON.stringify(['ai']) })
    const none = makeItem({ id: 3, tags_json: null })

    vi.mocked(searchDocuments).mockReturnValue([1, 2, 3])
    const repo = makeRepo([both, one, none])

    const results = await hybridSearch('query', repo, { tags: ['ai', 'tech'] })
    expect(results.map((r) => r.id)).toEqual([1])
  })

  it('empty tags array does not filter', async () => {
    const item = makeItem({ id: 1, tags_json: null })
    vi.mocked(searchDocuments).mockReturnValue([1])
    const repo = makeRepo([item])

    const results = await hybridSearch('query', repo, { tags: [] })
    expect(results).toHaveLength(1)
  })
})

describe('hybridSearch — text-only fallback', () => {
  it('returns text results when CLIP is not loaded', async () => {
    vi.mocked(isLoaded).mockReturnValue(false)
    vi.mocked(loadClip).mockRejectedValue(new Error('model not cached'))
    vi.mocked(searchDocuments).mockReturnValue([1])
    vi.mocked(searchVectors).mockReturnValue([])

    const item = makeItem({ id: 1 })
    const repo = makeRepo([item])

    const results = await hybridSearch('query', repo)
    expect(results).toHaveLength(1)
    expect(results[0].id).toBe(1)

    // Restore
    vi.mocked(isLoaded).mockReturnValue(true)
    vi.mocked(loadClip).mockResolvedValue(undefined)
  })
})
