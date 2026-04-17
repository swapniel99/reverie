import { describe, it, expect, vi, beforeEach } from 'vitest'

// vi.hoisted runs before vi.mock factories, making the spy available inside the factory.
const { mockTokenizerFn } = vi.hoisted(() => ({
  mockTokenizerFn: vi.fn().mockReturnValue({ input_ids: [] }),
}))

// Mock @huggingface/transformers before importing clip.ts
vi.mock('@huggingface/transformers', () => {
  const mockNormalize = vi.fn().mockReturnValue({
    tolist: vi.fn().mockReturnValue([[0.1, 0.2, 0.3]]),
  })

  const makeModel = () =>
    vi.fn().mockResolvedValue({
      text_embeds: { normalize: mockNormalize },
      image_embeds: { normalize: mockNormalize },
    })

  return {
    AutoTokenizer: {
      from_pretrained: vi.fn().mockResolvedValue(mockTokenizerFn),
    },
    CLIPTextModelWithProjection: {
      from_pretrained: vi.fn().mockResolvedValue(makeModel()),
    },
    CLIPVisionModelWithProjection: {
      from_pretrained: vi.fn().mockResolvedValue(makeModel()),
    },
    RawImage: {
      read: vi.fn().mockResolvedValue({
        width: 320,
        height: 240,
        resize: vi.fn().mockResolvedValue({
          crop: vi.fn().mockResolvedValue({
            rgb: vi.fn().mockReturnValue({
              data: new Uint8Array(224 * 224 * 3).fill(128),
            }),
          }),
        }),
      }),
    },
    Tensor: vi.fn().mockImplementation((_dtype: string, data: Float32Array, dims: number[]) => ({
      dtype: _dtype,
      data,
      dims,
    })),
    env: {
      backends: {
        onnx: { wasm: { numThreads: 1, wasmPaths: '' } },
      },
    },
  }
})

import {
  loadClip,
  encodeText,
  encodeImage,
  isLoaded,
  getBackend,
  setTextMaxLength,
} from '../../src/offscreen/clip'

beforeEach(async () => {
  vi.resetModules()
  // Stub navigator.gpu as absent so backend resolves to 'wasm'
  vi.stubGlobal('navigator', { gpu: undefined })
})

describe('loadClip', () => {
  it('loads models and sets isLoaded() true', async () => {
    await loadClip()
    expect(isLoaded()).toBe(true)
  })

  it('selects wasm backend when navigator.gpu is absent', async () => {
    await loadClip()
    expect(getBackend()).toBe('wasm')
  })

  it('is idempotent — second call does not re-load', async () => {
    const { CLIPTextModelWithProjection } = await import('@huggingface/transformers')
    await loadClip()
    await loadClip()
    // from_pretrained called once per model across both calls
    expect(CLIPTextModelWithProjection.from_pretrained).toHaveBeenCalledTimes(1)
  })
})

describe('encodeText', () => {
  it('returns a Float32Array', async () => {
    await loadClip()
    const result = await encodeText('a photo of a cat')
    expect(result).toBeInstanceOf(Float32Array)
  })

  it('passes max_length from setTextMaxLength to the tokenizer', async () => {
    await loadClip()
    setTextMaxLength(256)
    await encodeText('hello', 256)
    expect(mockTokenizerFn).toHaveBeenCalledWith(
      'hello',
      expect.objectContaining({ max_length: 256 })
    )
  })
})

describe('encodeImage', () => {
  it('returns a Float32Array', async () => {
    await loadClip()
    const result = await encodeImage('blob:http://example.com/fake')
    expect(result).toBeInstanceOf(Float32Array)
  })
})

describe('guard: unloaded state', () => {
  it('encodeText throws if models not loaded', async () => {
    // Import a fresh instance by resetting modules
    vi.resetModules()
    const { encodeText: freshEncode } = await import('../../src/offscreen/clip')
    await expect(freshEncode('test')).rejects.toThrow('Models not loaded')
  })
})
