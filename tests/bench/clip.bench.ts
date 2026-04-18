import { describe, bench, beforeAll, vi } from 'vitest'

// Mock transformers before importing clip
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
      from_pretrained: vi.fn().mockResolvedValue((text: string) => ({ input_ids: [] })),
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

import { loadClip, encodeText, encodeImage, getBackend } from '../../src/offscreen/clip'

describe('CLIP embedding perf (mocked)', () => {
  beforeAll(async () => {
    vi.stubGlobal('navigator', { gpu: undefined })
    await loadClip()
  })

  bench('encodeText (typical article)', async () => {
    await encodeText(
      'Reverie is a local-first Chrome extension for frictionless capture and semantic retrieval of web content. ' +
        'All processing, storage, and ML inference happen entirely on-device — no user data leaves the browser.'
    )
  })

  bench('encodeImage (warm)', async () => {
    await encodeImage('blob:http://example.com/test.jpg')
  })
})

describe('CLIP backend selection (mocked)', () => {
  bench('WebGPU available check', async () => {
    vi.stubGlobal('navigator', {
      gpu: {
        requestAdapter: vi.fn().mockResolvedValue({}),
      },
    })
    vi.resetModules()
    const { loadClip: loadWebGPU } = await import('../../src/offscreen/clip')
    await loadWebGPU()
  })
})
