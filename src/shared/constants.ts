// Single source of truth for model constants.
// All runtime code must read these values from schema_meta (populated from here on first init).
// Never hardcode these values outside this file — see CLAUDE.md Architecture Constraint #4.

export const DEFAULT_MODEL_VERSION = 'jinaai/jina-clip-v1'
export const DEFAULT_EMBEDDING_DIM = 512
export const DEFAULT_QUANTIZATION = 'q4' as const
// NOTE: 'fp32' and 'q4' are supported. Backend selection (WebGPU vs WASM) may override to 'q4'
// for memory efficiency.

// Maximum token length passed to the tokenizer (max_length parameter).
// jina-clip-v1 supports up to 8192 tokens architecturally; this is a conservative default
// that fits the 80ms warm-embed budget. Raise toward 8192 for better recall on long-form
// content — no model change required, only a benchmark re-run.
export const DEFAULT_TEXT_MAX_LENGTH = 512

// Keys used to read/write model constants in the schema_meta table.
export const SCHEMA_META_KEYS = {
  CURRENT_MODEL_VERSION: 'current_model_version',
  EMBEDDING_DIM: 'embedding_dim',
  QUANTIZATION: 'quantization',
  TEXT_MAX_LENGTH: 'text_max_length',
} as const
