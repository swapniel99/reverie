// Single source of truth for model constants.
// All runtime code must read these values from schema_meta (populated from here on first init).
// Never hardcode these values outside this file — see CLAUDE.md Architecture Constraint #4.

export const DEFAULT_MODEL_VERSION = 'Xenova/mobileclip_s2'
export const DEFAULT_EMBEDDING_DIM = 512
export const DEFAULT_QUANTIZATION = 'fp32' as const
// NOTE: Only 'fp32' and 'q4' are supported for MobileClip.
// Backend selection (WebGPU vs WASM) may override to 'q4' for memory efficiency.
// INT8 and other quantizations cause operator incompatibility.

// Keys used to read/write model constants in the schema_meta table.
export const SCHEMA_META_KEYS = {
  CURRENT_MODEL_VERSION: 'current_model_version',
  EMBEDDING_DIM: 'embedding_dim',
  QUANTIZATION: 'quantization',
} as const
