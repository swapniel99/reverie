// Hybrid search: CLIP vector search + FlexSearch full-text, fused with RRF.
//
// Pipeline (ARCHITECTURE.md §6):
//   encodeText → vector search k=50 + text search k=50
//   → fetch candidate rows → pre-fusion filter → RRF(k=60) → return top-k
//
// When CLIP is not loaded the query falls back to text-only ranking.

import type { ItemType, GridItem } from './db'
import type { Repository } from './db'
import { loadClip, encodeText, isLoaded } from './clip'
import { searchVectors } from './vector-index'
import { searchDocuments } from './text-index'

// ─── Types ────────────────────────────────────────────────────────────────────

export type SearchFilters = {
  item_type?: ItemType | null
  since?: number
  until?: number
  tags?: string[]
}

export type SearchResultItem = GridItem & { searchScore: number }

const RRF_K = 60
const CANDIDATE_K = 50

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Run hybrid search and return ranked results.
 * Falls back to text-only if CLIP is not loaded (model not yet downloaded).
 */
export async function hybridSearch(
  query: string,
  repo: Repository,
  filters: SearchFilters = {},
  limit = 20
): Promise<SearchResultItem[]> {
  const trimmed = query.trim()
  if (!trimmed) return []

  // Try to load CLIP (no-op if already loaded; fast warm-start from Cache API).
  // Do not block search on model download — fall back to text-only if unavailable.
  if (!isLoaded()) {
    try {
      await loadClip()
    } catch {
      // Model not cached yet — proceed with text-only.
    }
  }

  // ── Parallel search ──────────────────────────────────────────────────────────

  let vectorIds: number[] = []
  let textIds: number[] = []

  if (isLoaded()) {
    const queryVec = await encodeText(trimmed)
    ;[vectorIds, textIds] = await Promise.all([
      Promise.resolve(searchVectors(queryVec, CANDIDATE_K)),
      Promise.resolve(searchDocuments(trimmed, CANDIDATE_K)),
    ])
  } else {
    textIds = searchDocuments(trimmed, CANDIDATE_K)
  }

  // ── Fetch candidate rows ───────────────────────────────────────────────────

  const unionIds = dedupe([...vectorIds, ...textIds])
  const candidates = await repo.fetchItemsByIds(unionIds)

  // ── Pre-fusion filter ──────────────────────────────────────────────────────

  const filtered = applyFilters(candidates, filters)
  const filteredSet = new Set(filtered.map((i) => i.id))

  // ── RRF fusion ─────────────────────────────────────────────────────────────

  const scores = new Map<number, number>()

  const scoreSet = (ids: number[]) => {
    ids.forEach((id, rank) => {
      if (!filteredSet.has(id)) return
      scores.set(id, (scores.get(id) ?? 0) + 1 / (RRF_K + rank + 1))
    })
  }

  scoreSet(vectorIds)
  scoreSet(textIds)

  // Items that only appear in one source but pass filters still get a score.
  for (const item of filtered) {
    if (!scores.has(item.id)) scores.set(item.id, 0)
  }

  // ── Sort and return ────────────────────────────────────────────────────────

  filtered.sort((a, b) => (scores.get(b.id) ?? 0) - (scores.get(a.id) ?? 0))

  return filtered.slice(0, limit).map((item) => ({
    ...item,
    searchScore: scores.get(item.id) ?? 0,
  }))
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function dedupe(ids: number[]): number[] {
  const seen = new Set<number>()
  return ids.filter((id) => (seen.has(id) ? false : seen.add(id) && true))
}

function applyFilters(items: GridItem[], filters: SearchFilters): GridItem[] {
  return items.filter((item) => {
    if (filters.item_type && item.item_type !== filters.item_type) return false
    if (filters.since !== undefined && item.created_at < filters.since) return false
    if (filters.until !== undefined && item.created_at > filters.until) return false
    if (filters.tags && filters.tags.length > 0) {
      const itemTags: string[] = item.tags_json ? (JSON.parse(item.tags_json) as string[]) : []
      if (!filters.tags.every((t) => itemTags.includes(t))) return false
    }
    return true
  })
}
