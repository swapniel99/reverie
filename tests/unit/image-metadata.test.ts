import { describe, it, expect, vi } from 'vitest'

// ─── Mock transformers (RawImage) ─────────────────────────────────────────────

vi.mock('@huggingface/transformers', () => ({
  RawImage: {
    read: vi.fn(),
  },
}))

// ─── Mock CLIP encodeText ──────────────────────────────────────────────────────

vi.mock('../../src/offscreen/clip', () => ({
  encodeText: vi.fn(),
}))

import {
  rgbToColorBucket,
  extractImageVisualMetadata,
  CLIP_LABELS,
} from '../../src/offscreen/image-metadata'
import { RawImage } from '@huggingface/transformers'
import { encodeText } from '../../src/offscreen/clip'

// ─── rgbToColorBucket ────────────────────────────────────────────────────────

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

// ─── extractImageVisualMetadata ──────────────────────────────────────────────

describe('extractImageVisualMetadata — clip_labels ordering', () => {
  it('returns top-3 labels by dot-product score', async () => {
    // Build label embeddings: one-hot per label slot, so dot-product is controlled
    const labelCount = CLIP_LABELS.length
    vi.mocked(encodeText).mockImplementation(async (text: string) => {
      const idx = CLIP_LABELS.indexOf(text as (typeof CLIP_LABELS)[number])
      const v = new Float32Array(labelCount)
      if (idx >= 0) v[idx] = 1
      return v
    })

    // Image embedding has highest weight at index 2, then 5, then 9
    const imageEmbedding = new Float32Array(labelCount)
    imageEmbedding[2] = 0.9
    imageEmbedding[5] = 0.7
    imageEmbedding[9] = 0.5
    imageEmbedding[0] = 0.1

    // Mock RawImage for dominant_color extraction (returns tiny red image)
    const fakeRgb = {
      data: new Uint8Array([255, 0, 0, 255, 0, 0, 255, 0, 0, 255, 0, 0]),
      width: 2,
      height: 2,
    }
    const fakeSmall = { rgb: () => fakeRgb }
    const fakeImage = { resize: vi.fn().mockResolvedValue(fakeSmall) }
    vi.mocked(RawImage.read).mockResolvedValue(
      fakeImage as unknown as InstanceType<typeof RawImage>
    )

    const result = await extractImageVisualMetadata('https://example.com/img.jpg', imageEmbedding)

    expect(result.clip_labels).toHaveLength(3)
    expect(result.clip_labels[0]).toBe(CLIP_LABELS[2])
    expect(result.clip_labels[1]).toBe(CLIP_LABELS[5])
    expect(result.clip_labels[2]).toBe(CLIP_LABELS[9])
  })

  it('dominant_color extracted from image pixel data', async () => {
    vi.mocked(encodeText).mockResolvedValue(new Float32Array(CLIP_LABELS.length))

    // All pixels are blue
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

    const imageEmbedding = new Float32Array(CLIP_LABELS.length)
    const result = await extractImageVisualMetadata('https://example.com/img.jpg', imageEmbedding)

    expect(result.dominant_color).toBe('blue')
  })

  it('returns unknown dominant_color when RawImage.read throws', async () => {
    vi.mocked(encodeText).mockResolvedValue(new Float32Array(CLIP_LABELS.length))
    vi.mocked(RawImage.read).mockRejectedValue(new Error('fetch failed'))

    const imageEmbedding = new Float32Array(CLIP_LABELS.length)
    const result = await extractImageVisualMetadata('bad-url', imageEmbedding)

    expect(result.dominant_color).toBe('unknown')
    expect(result.clip_labels).toHaveLength(3)
  })
})
