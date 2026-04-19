// Single source of truth for model constants.
// All runtime code must read these values from schema_meta (populated from here on first init).
// Never hardcode these values outside this file — see CLAUDE.md Architecture Constraint #4.

export const DEFAULT_MODEL_VERSION = 'swapniel99/jina-clip-v1'
export const DEFAULT_EMBEDDING_DIM = 512
export const DEFAULT_QUANTIZATION = 'q4' as const
// Backend selection (clip.ts:resolveBackend) determines dtype: FP16 for WebGPU, Q4 for WASM.
// This constant is the WASM fallback; WebGPU overrides to fp16 at load time.

// Maximum token length passed to the tokenizer (max_length parameter).
// jina-clip-v1 supports up to 8192 tokens architecturally; this is a conservative default
// that fits the 80ms warm-embed budget. Raise toward 8192 for better recall on long-form
// content — no model change required, only a benchmark re-run.
export const DEFAULT_TEXT_MAX_LENGTH = 512

// Image embedding fusion weight (image vs title). Range (0, 1); title weight = 1 - this.
// Higher = more visual, lower = more title-semantic.
export const IMAGE_EMBEDDING_WEIGHT = 0.7

// CLIP Label classification
export const DEFAULT_CLIP_LABELS_TOP_K = 2
export const DEFAULT_CLIP_LABELS_THRESHOLD = 0.15
export const UI_CLIP_LABELS_DISPLAY_LIMIT = 8

// Keys used to read/write model constants in the schema_meta table.
export const SCHEMA_META_KEYS = {
  CURRENT_MODEL_VERSION: 'current_model_version',
  EMBEDDING_DIM: 'embedding_dim',
  QUANTIZATION: 'quantization',
  TEXT_MAX_LENGTH: 'text_max_length',
} as const
