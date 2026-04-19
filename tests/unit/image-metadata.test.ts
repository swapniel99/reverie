import { describe, it, expect, vi } from 'vitest'

vi.mock('../../src/offscreen/clip-labels', () => ({
  CLIP_LABELS: ['dummy-label-1', 'dummy-label-2'],
  COLOR_LABELS: ['red', 'blue', 'green'],
  computeClipLabels: vi.fn().mockResolvedValue(['dummy-label-1']),
  computeDominantColor: vi.fn().mockResolvedValue('blue'),
}))

import { extractImageVisualMetadata } from '../../src/offscreen/image-metadata'
import { computeClipLabels, computeDominantColor } from '../../src/offscreen/clip-labels'

describe('extractImageVisualMetadata', () => {
  it('returns dominant_color and clip_labels from CLIP', async () => {
    const embedding = new Float32Array(512).fill(0.1)
    vi.mocked(computeDominantColor).mockResolvedValue('blue')
    vi.mocked(computeClipLabels).mockResolvedValue(['nature and landscape'])

    const result = await extractImageVisualMetadata(embedding)

    expect(result.dominant_color).toBe('blue')
    expect(result.clip_labels).toEqual(['nature and landscape'])
    expect(computeDominantColor).toHaveBeenCalledWith(embedding)
    expect(computeClipLabels).toHaveBeenCalledWith(embedding)
  })

  it('runs color and label extraction in parallel', async () => {
    const order: string[] = []
    vi.mocked(computeDominantColor).mockImplementation(async () => {
      order.push('color')
      return 'red'
    })
    vi.mocked(computeClipLabels).mockImplementation(async () => {
      order.push('labels')
      return []
    })

    const embedding = new Float32Array(512)
    await extractImageVisualMetadata(embedding)

    expect(order).toHaveLength(2)
  })
})
