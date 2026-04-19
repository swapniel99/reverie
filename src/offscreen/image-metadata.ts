// Visual metadata extraction for image items — computed at Phase 2 embed time.
//
// Produces:
//   dominant_color — named color bucket (e.g. "blue", "green") via CLIP zero-shot argmax
//   clip_labels    — top-3 zero-shot scene/object labels using CLIP similarity
//
// Results are merged into items.metadata_json before the SQLite commit.

import { computeClipLabels, computeDominantColor } from './clip-labels'

// ─── Public API ───────────────────────────────────────────────────────────────

export type ImageVisualMetadata = {
  dominant_color: string
  clip_labels: string[]
}

/**
 * Extract dominant color and zero-shot CLIP labels for an image.
 * Requires CLIP to be loaded (loadClip() must have been called first).
 */
export async function extractImageVisualMetadata(
  imageEmbedding: Float32Array,
  fusedEmbedding: Float32Array
): Promise<ImageVisualMetadata> {
  const [dominant_color, clip_labels] = await Promise.all([
    computeDominantColor(imageEmbedding),
    computeClipLabels(fusedEmbedding),
  ])
  return { dominant_color, clip_labels }
}
