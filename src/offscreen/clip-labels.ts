// Universal zero-shot classification using CLIP — applies to all item types.
//
// CLIP operates in a shared text-image embedding space, so text-based items
// can be classified against these labels just as images can.

import { encodeText } from './clip'
import { DEFAULT_CLIP_LABELS_TOP_K, DEFAULT_CLIP_LABELS_THRESHOLD } from '../shared/constants'

// ─── Zero-shot label set ──────────────────────────────────────────────────────

export const CLIP_LABELS = [
  // ── Environment & Nature ──────────────────────────────────────────────────
  'nature and landscape',
  'home and interior',
  'architecture and buildings',
  'sky and clouds',
  'space and astronomy',
  'maps and geography',
  'gardening and plants',
  'travel and landmarks',

  // ── Objects & Technology ──────────────────────────────────────────────────
  'technology and gadgets',
  'consumer products and gear',
  'transportation and vehicles',
  'code and software',
  'gaming and esports',
  'cars and automotive',

  // ── People & Culture ──────────────────────────────────────────────────────
  'people and portraits',
  'fashion and clothing',
  'art and design',
  'music and performance',
  'movies and television',
  'sports and fitness',
  'religion and spirituality',
  'history and culture',
  'comics and anime',

  // ── Life & Living ─────────────────────────────────────────────────────────
  'food and drink',
  'animals and wildlife',
  'health and wellness',
  'parenting and family',
  'education and learning',

  // ── Information & Work ────────────────────────────────────────────────────
  'politics and current events',
  'business and finance',
  'investments and trading',
  'science and discovery',
  'data and analytics',
  'legal and official',
  'internet culture and social media',
  'literature and storytelling',

  // ── Visual Styles ─────────────────────────────────────────────────────────
  'textures and abstract art',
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
  topK = DEFAULT_CLIP_LABELS_TOP_K,
  minScore = DEFAULT_CLIP_LABELS_THRESHOLD
): Promise<string[]> {
  await ensureLabelEmbeddings()

  const scores: Array<[string, number]> = []
  for (const [label, vec] of labelEmbeddings) {
    let dot = 0
    for (let i = 0; i < embedding.length; i++) dot += embedding[i] * vec[i]
    scores.push([label, dot])
  }

  // // Debug: Show top candidates before filtering
  // const allSorted = [...scores].sort((a, b) => b[1] - a[1])
  // console.log(
  //   `[CLIP Labels] Top candidates (pre-threshold):`,
  //   allSorted
  //     .slice(0, 5)
  //     .map(([l, s]) => `${l} (${s.toFixed(3)})`)
  //     .join(', ')
  // )

  const filtered = scores.filter(([, score]) => score >= minScore)
  const top = filtered.sort((a, b) => b[1] - a[1]).slice(0, topK)

  // if (top.length > 0) {
  //   console.log(
  //     `[CLIP Labels] Threshold: ${minScore}. Final labels:`,
  //     top.map(([l, s]) => `${l} (${s.toFixed(3)})`).join(', ')
  //   )
  // } else {
  //   console.log(`[CLIP Labels] Threshold: ${minScore}. No labels passed threshold.`)
  // }

  return top.map(([label]) => label)
}
