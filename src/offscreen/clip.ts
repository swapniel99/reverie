// CLIP runtime for the offscreen document.
//
// Owns model loading (with download-progress callbacks), text encoding,
// and image encoding. Only this module may import @huggingface/transformers.
//
// Image preprocessing is manual — AutoProcessor does not support
// JinaCLIPImageProcessor. See CLAUDE.md §ML Model Details.

import {
  AutoTokenizer,
  CLIPTextModelWithProjection,
  CLIPVisionModelWithProjection,
  RawImage,
  Tensor,
  env,
  type PreTrainedTokenizer,
  type ProgressInfo,
} from '@huggingface/transformers'

// ORT falls back to jsdelivr CDN when it can't locate its WASM/MJS files, which
// violates MV3 CSP (script-src 'self'). Point wasmPaths to the extension root so
// ORT loads from the bundled copies in public/ instead of the CDN.
if (env.backends.onnx.wasm) {
  env.backends.onnx.wasm.numThreads = 1
  env.backends.onnx.wasm.wasmPaths = chrome.runtime.getURL('/')
}
import { DEFAULT_MODEL_VERSION, DEFAULT_TEXT_MAX_LENGTH } from '../shared/constants'

// ─── Types ────────────────────────────────────────────────────────────────────

export type ClipBackend = 'webgpu' | 'wasm'

// Re-export the library's progress type so callers don't need to import from transformers.
export type { ProgressInfo as ClipProgressEvent }

export type ClipLoadOptions = {
  modelVersion?: string
  onProgress?: (event: ProgressInfo) => void
}

// Jina CLIP v1 image preprocessing constants (from preprocessor_config.json).
const IMAGE_SIZE = 224
const MEAN = [0.48145466, 0.4578275, 0.40821073] as const
const STD = [0.26862954, 0.26130258, 0.27577711] as const

// ─── Module state ─────────────────────────────────────────────────────────────

let tokenizer: PreTrainedTokenizer | null = null
let textModel: CLIPTextModelWithProjection | null = null
let visionModel: CLIPVisionModelWithProjection | null = null
let loadedModelVersion: string | null = null
let selectedBackend: ClipBackend | null = null
let textMaxLength = DEFAULT_TEXT_MAX_LENGTH

// ─── Backend detection ────────────────────────────────────────────────────────

async function resolveBackend(): Promise<ClipBackend> {
  if ('gpu' in navigator) {
    try {
      const adapter = await (
        navigator.gpu as { requestAdapter(): Promise<unknown> }
      ).requestAdapter()
      if (adapter !== null) return 'webgpu'
    } catch {
      // WebGPU not available.
    }
  }
  return 'wasm'
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Load (or warm-start from Cache API) the CLIP models.
 * Safe to call multiple times — returns early if already loaded with the same version.
 */
export async function loadClip(opts: ClipLoadOptions = {}): Promise<void> {
  const modelVersion = opts.modelVersion ?? DEFAULT_MODEL_VERSION

  if (tokenizer && textModel && visionModel && loadedModelVersion === modelVersion) return

  const backend = await resolveBackend()
  selectedBackend = backend

  // FP16 for WebGPU (max quality), Q4 for WASM (memory efficiency).
  const dtype: 'fp16' | 'q4' = backend === 'webgpu' ? 'fp16' : 'q4'
  // console.log(`[CLIP] Loading ${modelVersion} — backend: ${backend}, dtype: ${dtype}`)

  const progressCallback = opts.onProgress ? opts.onProgress : undefined

  const loadOpts = {
    dtype,
    device: backend,
    ...(progressCallback ? { progress_callback: progressCallback } : {}),
  }

  ;[tokenizer, textModel, visionModel] = await Promise.all([
    AutoTokenizer.from_pretrained(
      modelVersion,
      progressCallback ? { progress_callback: progressCallback } : {}
    ),
    CLIPTextModelWithProjection.from_pretrained(
      modelVersion,
      loadOpts
    ) as Promise<CLIPTextModelWithProjection>,
    CLIPVisionModelWithProjection.from_pretrained(
      modelVersion,
      loadOpts
    ) as Promise<CLIPVisionModelWithProjection>,
  ])

  loadedModelVersion = modelVersion
}

/** Encode a text string into a normalized 512-dim Float32Array. */
export async function encodeText(text: string, maxLength?: number): Promise<Float32Array> {
  if (!tokenizer || !textModel) throw new Error('[CLIP] Models not loaded — call loadClip() first')

  const limit = maxLength ?? textMaxLength
  const inputs = tokenizer(text, { padding: true, truncation: true, max_length: limit })
  const { text_embeds } = await textModel(inputs)
  const normalized = text_embeds.normalize()
  return new Float32Array(normalized.tolist()[0] as number[])
}

/**
 * Encode an image into a normalized 512-dim Float32Array.
 * Accepts a URL string or blob URL — preprocessing is performed manually
 * (resize → center-crop 224×224 → normalize → float32 CHW Tensor).
 */
export async function encodeImage(imageUrl: string): Promise<Float32Array> {
  if (!visionModel) throw new Error('[CLIP] Models not loaded — call loadClip() first')

  const pixelValues = await preprocessImage(imageUrl)
  const { image_embeds } = await visionModel({ pixel_values: pixelValues })
  const normalized = image_embeds.normalize()
  return new Float32Array(normalized.tolist()[0] as number[])
}

/** Returns the backend selected at load time, or null if not yet loaded. */
export function getBackend(): ClipBackend | null {
  return selectedBackend
}

/** Returns the model version loaded, or null if not yet loaded. */
export function getLoadedModelVersion(): string | null {
  return loadedModelVersion
}

/** Returns true if models are ready for inference. */
export function isLoaded(): boolean {
  return tokenizer !== null && textModel !== null && visionModel !== null
}

/**
 * Set the token budget used by encodeText.
 * Reads from schema_meta at runtime so the constant can be tuned without a model change.
 */
export function setTextMaxLength(length: number): void {
  textMaxLength = length
}

// ─── Image preprocessing ──────────────────────────────────────────────────────

async function preprocessImage(imageUrl: string): Promise<Tensor> {
  const image = await RawImage.read(imageUrl)

  // Resize: shortest side → IMAGE_SIZE (bicubic by default in RawImage.resize)
  const { width, height } = image
  let newWidth: number, newHeight: number
  if (width <= height) {
    newWidth = IMAGE_SIZE
    newHeight = Math.round((height / width) * IMAGE_SIZE)
  } else {
    newHeight = IMAGE_SIZE
    newWidth = Math.round((width / height) * IMAGE_SIZE)
  }
  const resized = await image.resize(newWidth, newHeight)

  // Center crop to IMAGE_SIZE × IMAGE_SIZE
  const left = Math.floor((newWidth - IMAGE_SIZE) / 2)
  const top = Math.floor((newHeight - IMAGE_SIZE) / 2)
  const cropped = await resized.crop([left, top, left + IMAGE_SIZE, top + IMAGE_SIZE])

  const rgb = cropped.rgb()
  const { data } = rgb
  const numPixels = IMAGE_SIZE * IMAGE_SIZE
  const float32 = new Float32Array(3 * numPixels)

  for (let i = 0; i < numPixels; i++) {
    const r = data[i * 3] / 255
    const g = data[i * 3 + 1] / 255
    const b = data[i * 3 + 2] / 255
    // CHW layout expected by the ONNX vision model
    float32[0 * numPixels + i] = (r - MEAN[0]) / STD[0]
    float32[1 * numPixels + i] = (g - MEAN[1]) / STD[1]
    float32[2 * numPixels + i] = (b - MEAN[2]) / STD[2]
  }

  return new Tensor('float32', float32, [1, 3, IMAGE_SIZE, IMAGE_SIZE])
}
