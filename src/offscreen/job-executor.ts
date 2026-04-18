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
import { DEFAULT_MODEL_VERSION } from '../shared/constants'

export type JobRow = { id: number; item_id: number; kind: JobKind; attempts: number }

export type JobResult = {
  itemId: number
  item_type: string
  title: string
  status: 'indexed'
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
      if (desc) return `${item.title}\n\n${desc}`
      if (item.plain_text) return `${item.title}\n\n${item.plain_text.slice(0, 2000)}`
      return item.title
    }
    case 'highlight':
      return item.plain_text ?? item.title
    case 'video': {
      const desc = str(meta.description) ?? str(meta.og_description)
      return desc ? `${item.title}\n\n${desc}` : item.title
    }
    case 'product': {
      const desc = str(meta.description)
      return desc ? `${item.title}\n\n${desc}` : item.title
    }
    case 'recipe': {
      const ingredients = meta.ingredients
      if (Array.isArray(ingredients))
        return `${item.title}\n\n${(ingredients as string[]).join(', ')}`
      const desc = str(meta.description)
      return desc ? `${item.title}\n\n${desc}` : item.title
    }
    case 'image': {
      const altText = str(meta.alt) ?? str(meta.filename)
      return altText ?? str(meta.source_page_title) ?? item.title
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
      embedding = imageUrl
        ? await encodeImage(imageUrl)
        : await encodeText(prepareEmbeddingText(item))

      if (imageUrl) {
        try {
          const visualMeta = await extractImageVisualMetadata(imageUrl, embedding)
          updatedMetadataJson = JSON.stringify({ ...meta, ...visualMeta })
        } catch {
          // Visual metadata is best-effort — don't fail the embed job.
        }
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

  // In-memory index mutations after the durable SQLite commit
  const tags: string[] = item.tags_json ? (JSON.parse(item.tags_json) as string[]) : []
  const body = item.plain_text ?? ''

  // Merge CLIP-generated visual labels into the keyword index so that images are
  // searchable by their auto-detected category (e.g. "nature", "architecture").
  // clip_labels are only present on image items that had a resolvable imageUrl.
  const clipLabels: string[] = updatedMetadataJson
    ? (((JSON.parse(updatedMetadataJson) as Record<string, unknown>).clip_labels as
        | string[]
        | undefined) ?? [])
    : []
  const indexTags = clipLabels.length > 0 ? [...tags, ...clipLabels] : tags

  if (job.kind === 'reindex') {
    updateVector(job.item_id, embedding)
    updateDocument(job.item_id, item.title, body, indexTags)
  } else {
    addVector(job.item_id, embedding)
    addDocument(job.item_id, item.title, body, indexTags)
  }

  return { itemId: job.item_id, item_type: item.item_type, title: item.title, status: 'indexed' }
}
