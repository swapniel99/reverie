// Universal zero-shot classification using CLIP — applies to all item types.
//
// CLIP operates in a shared text-image embedding space, so text-based items
// can be classified against these labels just as images can.

import { encodeText } from './clip'
import { DEFAULT_CLIP_LABELS_TOP_K, DEFAULT_CLIP_LABELS_THRESHOLD } from '../shared/constants'

// ─── Zero-shot label set ──────────────────────────────────────────────────────

// ─── Zero-shot label set ──────────────────────────────────────────────────────

export const TOPIC_LABELS = [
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
  'technology and innovative gadgets',
  'computing and hardware',
  'consumer products and gear',
  'transportation and vehicles',
  'software development and source code',
  'gaming and esports',
  'cars and automotive',

  // ── People & Culture ──────────────────────────────────────────────────────
  'people and portraits',
  'fashion, apparel and clothing',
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
  'user interface and web design',
  'internet culture and social media',
  'literature and storytelling',
] as const

export const MEDIA_FORMAT_LABELS = [
  'screenshot',
  'website or web page',
  'meme or internet culture',
  'illustration and drawing',
  'diagram and chart',
  'photograph',
  'poster or flyer',
  'book cover',
  'textures and abstract art',
] as const

export const CLIP_LABELS = [...TOPIC_LABELS, ...MEDIA_FORMAT_LABELS] as const

export type ClipLabel = (typeof CLIP_LABELS)[number]

const FORMAT_LABEL_SET = new Set<string>(MEDIA_FORMAT_LABELS)

// ─── Dominant color label set ─────────────────────────────────────────────────

export const COLOR_LABELS = [
  'red',
  'orange',
  'yellow',
  'green',
  'teal',
  'blue',
  'indigo',
  'purple',
  'brown',
  'pink',
  'black',
  'white',
  'gray',
] as const

export type ColorLabel = (typeof COLOR_LABELS)[number]

// CLIP prompt template for color classification.
const colorPrompt = (color: string) => `a photo with ${color} as the dominant color`

// ─── Embedding caches ─────────────────────────────────────────────────────────

// Cache label embeddings across jobs (computed once per offscreen wake-up).
const labelEmbeddings = new Map<string, Float32Array>()
const colorEmbeddings = new Map<string, Float32Array>()

async function ensureColorEmbeddings(): Promise<void> {
  for (const color of COLOR_LABELS) {
    if (!colorEmbeddings.has(color)) {
      colorEmbeddings.set(color, await encodeText(colorPrompt(color)))
    }
  }
}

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

  const formatMatches: Array<[string, number]> = []
  const topicMatches: Array<[string, number]> = []

  for (const [label, vec] of labelEmbeddings) {
    let dot = 0
    for (let i = 0; i < embedding.length; i++) dot += embedding[i] * vec[i]

    if (dot >= minScore) {
      if (FORMAT_LABEL_SET.has(label)) {
        formatMatches.push([label, dot])
      } else {
        topicMatches.push([label, dot])
      }
    }
  }

  // Sort and select
  const bestFormat = formatMatches.sort((a, b) => b[1] - a[1]).slice(0, 1)
  const bestTopics = topicMatches.sort((a, b) => b[1] - a[1]).slice(0, topK)

  // Merge: Format first, then Topics
  const final = [...bestFormat, ...bestTopics]
  return final.map(([label]) => label)
}

/**
 * Return the dominant color bucket for a given embedding (image or text).
 * Always returns a value — no threshold, just argmax over COLOR_LABELS.
 */
export async function computeDominantColor(embedding: Float32Array): Promise<ColorLabel> {
  await ensureColorEmbeddings()

  let bestColor: ColorLabel = 'gray'
  let bestScore = -Infinity
  for (const [color, vec] of colorEmbeddings) {
    let dot = 0
    for (let i = 0; i < embedding.length; i++) dot += embedding[i] * vec[i]
    if (dot > bestScore) {
      bestScore = dot
      bestColor = color as ColorLabel
    }
  }
  return bestColor
}
