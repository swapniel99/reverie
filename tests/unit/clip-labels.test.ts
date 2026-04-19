import { describe, it, expect, vi } from 'vitest'
import {
  CLIP_LABELS,
  TOPIC_LABELS,
  MEDIA_FORMAT_LABELS,
  computeClipLabels,
} from '../../src/offscreen/clip-labels'
import { encodeText } from '../../src/offscreen/clip'

vi.mock('../../src/offscreen/clip', () => ({
  encodeText: vi.fn(),
}))

describe('computeClipLabels', () => {
  it('returns diverse labels (1 format + top-K topics)', async () => {
    const labelCount = CLIP_LABELS.length
    vi.mocked(encodeText).mockImplementation(async (text: string) => {
      const idx = CLIP_LABELS.indexOf(text as (typeof CLIP_LABELS)[number])
      const v = new Float32Array(labelCount)
      if (idx >= 0) v[idx] = 1
      return v
    })

    // Indices:
    // 38: screenshot (Format)
    // 1: home and interior (Topic)
    // 4: space and astronomy (Topic)
    // 6: gardening and plants (Topic)
    const embedding = new Float32Array(labelCount)
    embedding[38] = 0.99 // Format
    embedding[1] = 0.95 // Topic
    embedding[4] = 0.85 // Topic
    embedding[6] = 0.75 // Topic

    const results = await computeClipLabels(embedding, 2)

    // Expected: 1 format + 2 topics = 3 total
    expect(results).toHaveLength(3)
    expect(results[0]).toBe(CLIP_LABELS[38]) // Best format
    expect(results[1]).toBe(CLIP_LABELS[1]) // Best topic 1
    expect(results[2]).toBe(CLIP_LABELS[4]) // Best topic 2
  })

  it('handles empty/zero embeddings gracefully when threshold is 0', async () => {
    vi.mocked(encodeText).mockResolvedValue(new Float32Array(CLIP_LABELS.length).fill(0))
    const embedding = new Float32Array(CLIP_LABELS.length).fill(0)

    // Pass minScore = 0 to override default threshold for this test
    const results = await computeClipLabels(embedding, 3, 0)
    // Now returns 1 format + 3 topics = 4
    expect(results).toHaveLength(4)
    // Should return the first labels of each bucket
    expect(results).toContain(MEDIA_FORMAT_LABELS[0])
    expect(results).toContain(TOPIC_LABELS[0])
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
    embedding[10] = 0.5 // Topic above threshold
    embedding[12] = 0.1 // Topic below threshold
    embedding[40] = 0.05 // Format below threshold

    const results = await computeClipLabels(embedding, 3, 0.35)

    // Only index 10 (Topic) passes. Format pool is empty.
    expect(results).toHaveLength(1)
    expect(results[0]).toBe(CLIP_LABELS[10])
  })
})
