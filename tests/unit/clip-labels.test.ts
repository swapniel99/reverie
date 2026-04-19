import { describe, it, expect, vi } from 'vitest'
import { CLIP_LABELS, computeClipLabels } from '../../src/offscreen/clip-labels'
import { encodeText } from '../../src/offscreen/clip'

vi.mock('../../src/offscreen/clip', () => ({
  encodeText: vi.fn(),
}))

describe('computeClipLabels', () => {
  it('returns top-3 labels based on cosine similarity (dot product)', async () => {
    // Build mock label embeddings: one-hot for simplicity
    const labelCount = CLIP_LABELS.length
    vi.mocked(encodeText).mockImplementation(async (text: string) => {
      const idx = CLIP_LABELS.indexOf(text as (typeof CLIP_LABELS)[number])
      const v = new Float32Array(labelCount)
      if (idx >= 0) v[idx] = 1
      return v
    })

    // Embedding has highest overlap with indices 1, 4, 6
    const embedding = new Float32Array(labelCount)
    embedding[1] = 0.95
    embedding[4] = 0.85
    embedding[6] = 0.75
    embedding[0] = 0.1

    const results = await computeClipLabels(embedding, 3)

    expect(results).toHaveLength(3)
    expect(results[0]).toBe(CLIP_LABELS[1])
    expect(results[1]).toBe(CLIP_LABELS[4])
    expect(results[2]).toBe(CLIP_LABELS[6])
  })

  it('handles empty/zero embeddings gracefully when threshold is 0', async () => {
    vi.mocked(encodeText).mockResolvedValue(new Float32Array(CLIP_LABELS.length).fill(0))
    const embedding = new Float32Array(CLIP_LABELS.length).fill(0)

    // Pass minScore = 0 to override default threshold for this test
    const results = await computeClipLabels(embedding, 3, 0)
    expect(results).toHaveLength(3)
    // Should return the first 3 labels (if scores are all 0)
    expect(results[0]).toBe(CLIP_LABELS[0])
  })

  it('filters labels by similarity threshold', async () => {
    const labelCount = CLIP_LABELS.length
    vi.mocked(encodeText).mockImplementation(async (text: string) => {
      const idx = CLIP_LABELS.indexOf(text as (typeof CLIP_LABELS)[number])
      const v = new Float32Array(labelCount)
      if (idx >= 0) v[idx] = 1
      return v
    })

    const embedding = new Float32Array(labelCount)
    embedding[10] = 0.5 // Above default threshold (0.35)
    embedding[12] = 0.1 // Below default threshold

    const results = await computeClipLabels(embedding, 3, 0.35)

    expect(results).toHaveLength(1)
    expect(results[0]).toBe(CLIP_LABELS[10])
  })
})
