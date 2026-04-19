// Phase 2 job executor: embeds items and updates HNSW + FlexSearch indexes.
// Runs entirely inside the offscreen document.
// Architecture Constraint #2: SQLite transaction (embedding + status + job deletion)
// completes before in-memory index mutations so partial state is impossible on crash.

import type { Item, Repository, DatabaseClient, JobKind } from './db'
import { encodeText, encodeImage, loadClip, getLoadedModelVersion } from './clip'
import { addVector, updateVector, initVectorIndex } from './vector-index'
import { addDocument, updateDocument, loadTextIndex } from './text-index'
import { extractImageVisualMetadata } from './image-metadata'
import { computeClipLabels } from './clip-labels'
import { DEFAULT_MODEL_VERSION, IMAGE_EMBEDDING_WEIGHT } from '../shared/constants'

export type JobRow = { id: number; item_id: number; kind: JobKind; attempts: number }

export type JobResult = {
  itemId: number
  item_type: string
  title: string
  status: 'indexed'
}

// Fuse image and title embeddings for classification (not stored — search uses image-only).
// Both CLIP embeddings are unit-normalized; averaging + renormalizing yields a valid
// midpoint in the shared text-image space, reducing visual ambiguity with title signal.
function fuseEmbeddings(a: Float32Array, b: Float32Array): Float32Array {
  const out = new Float32Array(a.length)
  for (let i = 0; i < a.length; i++)
    out[i] = IMAGE_EMBEDDING_WEIGHT * a[i] + (1 - IMAGE_EMBEDDING_WEIGHT) * b[i]
  let norm = 0
  for (let i = 0; i < out.length; i++) norm += out[i] * out[i]
  norm = Math.sqrt(norm)
  if (norm > 0) for (let i = 0; i < out.length; i++) out[i] /= norm
  return out
}

let textIndexLoaded = false

async function ensureTextIndex(): Promise<void> {
  if (textIndexLoaded) return
  textIndexLoaded = true
  await loadTextIndex()
}

// ─── Text preparation (Architecture §5.4) ────────────────────────────────────

export function prepareEmbeddingText(item: Item): string {
  const meta = item.metadata_json ? (JSON.parse(item.metadata_json) as Record<string, unknown>) : {}
  const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined)

  switch (item.item_type) {
    case 'article': {
      const desc = str(meta.description) ?? str(meta.og_description)
      const domain = item.source_url
        ? new URL(item.source_url).hostname.replace(/^www\./, '')
        : undefined
      const preamble = domain
        ? `An article about: ${item.title} (on ${domain})`
        : `An article about: ${item.title}`
      if (desc) return `${preamble}\n\n${desc}`
      if (item.plain_text) return `${preamble}\n\n${item.plain_text.slice(0, 2000)}`
      return preamble
    }
    case 'highlight':
      return `A text highlight about: ${item.plain_text ?? item.title}`
    case 'video': {
      const desc = str(meta.description) ?? str(meta.og_description)
      const preamble = 'A video about: '
      return desc ? `${preamble}${item.title}\n\n${desc}` : `${preamble}${item.title}`
    }
    case 'product': {
      const brand = str(meta.brand)
      const desc = str(meta.description)
      const productTitle = brand ? `${brand} ${item.title}` : item.title
      return desc ? `Product: ${productTitle}\n\n${desc}` : `Product: ${productTitle}`
    }
    case 'recipe': {
      const ingredients = meta.ingredients
      const preamble = `A cooking recipe for ${item.title}.`
      if (Array.isArray(ingredients))
        return `${preamble} Ingredients include: ${(ingredients as string[]).join(', ')}`
      const desc = str(meta.description)
      return desc ? `${preamble} ${desc}` : preamble
    }
    case 'image': {
      const altText = str(meta.alt) ?? str(meta.filename)
      const subject = altText ?? str(meta.source_page_title) ?? item.title
      return `A photo of: ${subject}`
    }
    default:
      return item.title
  }
}

// ─── Job execution ────────────────────────────────────────────────────────────

export async function executeJob(
  job: JobRow,
  repo: Repository,
  client: DatabaseClient
): Promise<JobResult> {
  const item = await repo.getItem(job.item_id)
  if (!item) throw new Error(`[JobExecutor] Item ${job.item_id} not found`)

  // Ensure CLIP model and indexes are ready before computing
  await loadClip()
  await initVectorIndex()
  await ensureTextIndex()

  let embedding: Float32Array
  let updatedMetadataJson: string | null = item.metadata_json ?? null

  if (item.item_type === 'image') {
    const meta = item.metadata_json
      ? (JSON.parse(item.metadata_json) as Record<string, unknown>)
      : {}
    const imageUrl =
      (meta.screenshot_data_url as string | undefined) ?? item.source_url ?? undefined
    try {
      if (imageUrl) {
        const [imageEmb, titleEmb] = await Promise.all([
          encodeImage(imageUrl),
          encodeText(item.title),
        ])
        embedding = fuseEmbeddings(imageEmb, titleEmb)
        try {
          const visualMeta = await extractImageVisualMetadata(imageEmb, embedding)
          updatedMetadataJson = JSON.stringify({ ...meta, ...visualMeta })
        } catch {
          // Visual metadata is best-effort — don't fail the embed job.
        }
      } else {
        embedding = await encodeText(prepareEmbeddingText(item))
      }
    } catch {
      // Image fetch failed — fall back to text embedding
      embedding = await encodeText(prepareEmbeddingText(item))
    }
  } else {
    embedding = await encodeText(prepareEmbeddingText(item))
  }

  // Ensure all item types have clip_labels.
  // Images with a resolvable URL already have them (set by extractImageVisualMetadata above).
  // Text items (articles, videos, highlights, etc.) and image fallbacks get them here
  // via text-to-text semantic matching in CLIP's shared embedding space.
  const metaForLabelCheck: Record<string, unknown> = updatedMetadataJson
    ? (JSON.parse(updatedMetadataJson) as Record<string, unknown>)
    : {}
  if (!metaForLabelCheck.clip_labels) {
    try {
      const clipLabels = await computeClipLabels(embedding)
      updatedMetadataJson = JSON.stringify({ ...metaForLabelCheck, clip_labels: clipLabels })
    } catch {
      // Best-effort — don't fail the job.
    }
  }

  const embeddingBlob = new Uint8Array(embedding.buffer)
  const modelVersion = getLoadedModelVersion() ?? DEFAULT_MODEL_VERSION

  // Atomic SQLite transaction: update embedding + status, delete job row
  await client.transaction(async () => {
    await repo.updateItem(job.item_id, {
      embedding: embeddingBlob,
      embedding_model_version: modelVersion,
      status: 'indexed',
      ...(updatedMetadataJson !== item.metadata_json ? { metadata_json: updatedMetadataJson } : {}),
    })
    await repo.completeJob(job.id)
  })

  // 3. Elevate CLIP labels and Colors to real tags (Initial Save only)
  // This allows the user to see, edit, and remove them like any other tag.
  if (job.kind === 'embed') {
    const finalMeta = updatedMetadataJson ? JSON.parse(updatedMetadataJson) : {}
    const clipLabels: string[] = finalMeta.clip_labels ?? []
    const dominantColor: string | undefined = finalMeta.dominant_color
    const tagsToAdd = dominantColor ? [...clipLabels, dominantColor] : [...clipLabels]

    for (const label of tagsToAdd) {
      try {
        await repo.addItemTag(job.item_id, label)
      } catch (err) {
        console.error(`[JobExecutor] Failed to add auto-tag "${label}":`, err)
      }
    }
  }

  // In-memory index mutations after the durable SQLite commit.
  // We re-fetch the item to get the final tags_json (in case labels were added above).
  const freshItem = await repo.getItem(job.item_id)
  if (!freshItem) throw new Error(`[JobExecutor] Item ${job.item_id} lost during processing`)

  const tags: string[] = freshItem.tags_json ? (JSON.parse(freshItem.tags_json) as string[]) : []
  const body = freshItem.plain_text ?? ''

  if (job.kind === 'embed') {
    addVector(freshItem.id, embedding)
    addDocument(freshItem.id, freshItem.title, body, tags)
  } else {
    updateVector(freshItem.id, embedding)
    updateDocument(freshItem.id, freshItem.title, body, tags)
  }

  return {
    itemId: freshItem.id,
    item_type: freshItem.item_type,
    title: freshItem.title,
    status: 'indexed',
  }
}
