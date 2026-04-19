import { describe, it, expect, vi } from 'vitest'
import { RawImage } from '@huggingface/transformers'

// ─── Mock transformers (RawImage) ─────────────────────────────────────────────

vi.mock('@huggingface/transformers', () => ({
  RawImage: {
    read: vi.fn(),
  },
}))

// ─── Mock labels utility ───────────────────────────────────────────────────────

vi.mock('../../src/offscreen/clip-labels', () => ({
  CLIP_LABELS: ['dummy-label-1', 'dummy-label-2'],
  computeClipLabels: vi.fn().mockResolvedValue(['dummy-label-1']),
}))

import { extractImageVisualMetadata } from '../../src/offscreen/image-metadata'
// import { rgbToColorBucket } from '../../src/offscreen/image-metadata'
import { computeClipLabels } from '../../src/offscreen/clip-labels'

// ─── rgbToColorBucket ────────────────────────────────────────────────────────

/*
describe('rgbToColorBucket', () => {
  it('pure red → red', () => expect(rgbToColorBucket(1, 0, 0)).toBe('red'))
  it('pure green → green', () => expect(rgbToColorBucket(0, 1, 0)).toBe('green'))
  it('pure blue → blue', () => expect(rgbToColorBucket(0, 0, 1)).toBe('blue'))
  it('near-black → black', () => expect(rgbToColorBucket(0.05, 0.05, 0.05)).toBe('black'))
  it('near-white → white', () => expect(rgbToColorBucket(0.95, 0.95, 0.95)).toBe('white'))
  it('neutral gray → gray', () => expect(rgbToColorBucket(0.5, 0.5, 0.5)).toBe('gray'))
  it('orange hue → orange', () => expect(rgbToColorBucket(1, 0.55, 0)).toBe('orange'))
  it('yellow hue → yellow', () => expect(rgbToColorBucket(1, 1, 0)).toBe('yellow'))
  it('teal hue → teal', () => expect(rgbToColorBucket(0, 0.8, 0.7)).toBe('teal'))
  it('purple hue → purple', () => expect(rgbToColorBucket(0.6, 0, 0.8)).toBe('purple'))
  it('indigo hue → indigo', () => expect(rgbToColorBucket(0.3, 0, 0.9)).toBe('indigo'))
})
*/

// ─── extractImageVisualMetadata ──────────────────────────────────────────────

describe('extractImageVisualMetadata', () => {
  it('orchestrates color and label extraction', async () => {
    // Mock RawImage (returns tiny blue image)
    const w = 4,
      h = 4
    const data = new Uint8Array(w * h * 3)
    for (let i = 0; i < w * h; i++) {
      data[i * 3] = 0
      data[i * 3 + 1] = 0
      data[i * 3 + 2] = 255
    }
    const fakeRgb = { data, width: w, height: h }
    const fakeSmall = { rgb: () => fakeRgb }
    const fakeImage = { resize: vi.fn().mockResolvedValue(fakeSmall) }
    vi.mocked(RawImage.read).mockResolvedValue(
      fakeImage as unknown as InstanceType<typeof RawImage>
    )

    vi.mocked(computeClipLabels).mockResolvedValue(['nature and landscape'])

    const imageEmbedding = new Float32Array(512)
    const result = await extractImageVisualMetadata('https://example.com/img.jpg', imageEmbedding)

    expect(result.dominant_color).toBe('unknown') // Disabled for now
    expect(result.clip_labels).toEqual(['nature and landscape'])
    expect(computeClipLabels).toHaveBeenCalledWith(imageEmbedding)
  })

  it('returns unknown dominant_color when RawImage.read throws', async () => {
    vi.mocked(RawImage.read).mockRejectedValue(new Error('fetch failed'))

    const result = await extractImageVisualMetadata('bad-url', new Float32Array(512))

    expect(result.dominant_color).toBe('unknown')
    expect(result.clip_labels).toHaveLength(1)
  })
})
