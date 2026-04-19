import type { GridItem, ItemType } from '../../offscreen/db'

// ─── Helpers ─────────────────────────────────────────────────────────────────

const TYPE_LABEL: Record<ItemType, string> = {
  article: 'Article',
  image: 'Image',
  video: 'Video',
  product: 'Product',
  recipe: 'Recipe',
  highlight: 'Highlight',
}

function relativeDate(ts: number): string {
  const diff = Date.now() - ts
  if (diff < 60_000) return 'just now'
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)}d ago`
  return new Date(ts).toLocaleDateString()
}

function domain(url: string | null): string {
  if (!url) return ''
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

function parseTags(tagsJson: string | null): string[] {
  if (!tagsJson) return []
  try {
    return JSON.parse(tagsJson) as string[]
  } catch {
    return []
  }
}

// ─── Component ────────────────────────────────────────────────────────────────

type Props = {
  item: GridItem
  onOpen: () => void
  onPin: () => void
  onRetry?: () => void
  onDelete: () => void
}

export function ItemCard({ item, onOpen, onPin, onRetry, onDelete }: Props) {
  const tags = parseTags(item.tags_json)
  const host = domain(item.source_url)
  const pinned = item.pinned === 1

  return (
    <li
      onClick={onOpen}
      class="flex flex-col gap-1.5 rounded-lg border border-border bg-surface p-3
             hover:border-border-strong cursor-pointer transition-colors duration-fast ease-smooth
             animate-card-in"
    >
      {/* Row 1: type badge + pin + status */}
      <div class="flex items-center justify-between gap-2">
        <span class="shrink-0 rounded-full bg-accent-subtle px-2 py-0.5 text-xs font-medium text-accent">
          {TYPE_LABEL[item.item_type]}
        </span>
        <div class="flex items-center gap-1.5 ml-auto">
          {item.status === 'pending_embedding' && (
            <span class="rounded-full bg-accent/15 px-2 py-0.5 text-xs font-medium text-accent animate-pulse-soft">
              Indexing…
            </span>
          )}
          {item.status === 'failed' && (
            <button
              onClick={(e) => {
                e.stopPropagation()
                onRetry?.()
              }}
              class="rounded-full bg-red-500/15 px-2 py-0.5 text-xs font-medium text-error animate-badge-in
                     hover:bg-red-500/30 transition-colors duration-fast ease-smooth"
              title="Retry indexing"
            >
              Failed — Retry
            </button>
          )}
          <button
            onClick={(e) => {
              e.stopPropagation()
              onPin()
            }}
            title={pinned ? 'Unpin' : 'Pin to Top of Mind'}
            class="rounded p-0.5 text-text-tertiary hover:text-accent transition-colors duration-fast ease-smooth"
          >
            {pinned ? '📌' : '🔲'}
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation()
              onDelete()
            }}
            title="Delete"
            class="rounded p-0.5 text-text-tertiary hover:text-error transition-colors duration-fast ease-smooth"
          >
            ✕
          </button>
        </div>
      </div>

      {/* Row 2: title */}
      <p class="line-clamp-2 text-sm font-medium text-text-primary leading-snug">{item.title}</p>

      {/* Row 3: domain + date */}
      <p class="text-xs text-text-tertiary">
        {host && <>{host} · </>}
        {relativeDate(item.created_at)}
      </p>

      {/* Row 4: tags (max 3 shown) */}
      {tags.length > 0 && (
        <div class="flex flex-wrap gap-1">
          {tags.slice(0, 3).map((tag) => (
            <span
              key={tag}
              class="rounded-full border border-border px-2 py-0.5 text-xs text-text-secondary"
            >
              {tag}
            </span>
          ))}
          {tags.length > 3 && (
            <span class="rounded-full border border-border px-2 py-0.5 text-xs text-text-tertiary">
              +{tags.length - 3}
            </span>
          )}
        </div>
      )}
    </li>
  )
}
