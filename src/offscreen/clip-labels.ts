// Universal zero-shot classification using CLIP — applies to all item types.
//
// CLIP operates in a shared text-image embedding space, so text-based items
// can be classified against these labels just as images can.

import { encodeText } from './clip'
import { DEFAULT_CLIP_LABELS_TOP_K } from '../shared/constants'

// ─── Zero-shot label set ──────────────────────────────────────────────────────

export const CLIP_LABELS = [
  // ── Original labels ───────────────────────────────────────────────────────
  'nature and landscape',
  'indoor interior',
  'food and drink',
  'fashion and clothing',
  'architecture and buildings',
  'technology and devices',
  'art and design',
  'sports and fitness',
  'people and portraits',
  'animals and wildlife',
  'transportation and vehicles',
  'abstract and pattern',
  'product and object',
  'text and document',
  'sky and clouds',
  // ── Extended labels (high-impact gaps) ───────────────────────────────────
  'religion and spirituality', // temples, deities, shrines, rituals
  'charts and infographics', // graphs, data visualizations, diagrams
  'space and astronomy', // planets, galaxies, stars, nebulae
  'music and performance', // concerts, instruments, sheet music
  // ── Extended labels (medium-impact gaps) ─────────────────────────────────
  'comics and illustration', // comics, anime, cartoons, digital art
  'medical and health', // anatomy diagrams, x-rays, healthcare imagery
  'gaming', // video game screenshots, gaming setups
  'maps and geography', // world maps, city maps, geographic charts
] as const

export type ClipLabel = (typeof CLIP_LABELS)[number]

// Cache label embeddings across jobs (computed once per offscreen wake-up).
const labelEmbeddings = new Map<string, Float32Array>()

async function ensureLabelEmbeddings(): Promise<void> {
  for (const label of CLIP_LABELS) {
    if (!labelEmbeddings.has(label)) {
      labelEmbeddings.set(label, await encodeText(label))
    }
  }
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Compute the top-K CLIP labels for a given embedding (text or image).
 */
export async function computeClipLabels(
  embedding: Float32Array,
  topK = DEFAULT_CLIP_LABELS_TOP_K
): Promise<string[]> {
  await ensureLabelEmbeddings()

  const scores: Array<[string, number]> = []
  for (const [label, vec] of labelEmbeddings) {
    let dot = 0
    for (let i = 0; i < embedding.length; i++) dot += embedding[i] * vec[i]
    scores.push([label, dot])
  }

  scores.sort((a, b) => b[1] - a[1])
  return scores.slice(0, topK).map(([label]) => label)
}
