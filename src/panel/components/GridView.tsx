import type { GridItem, ItemType } from '../../offscreen/db'
import type { SearchResultItem } from '../../offscreen/search'
import { ItemCard } from './ItemCard'
import { UI_CLIP_LABELS_DISPLAY_LIMIT } from '../../shared/constants'

// ─── Types ────────────────────────────────────────────────────────────────────

export type DatePreset = 'all' | 'today' | 'week' | 'month'

export type Filters = {
  item_type: ItemType | null
  datePreset: DatePreset
  dominantColor: string | null
  clipLabel: string | null
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

const TYPE_FILTERS: Array<{ value: ItemType | null; label: string }> = [
  { value: null, label: 'All' },
  { value: 'article', label: 'Article' },
  { value: 'image', label: 'Image' },
  { value: 'video', label: 'Video' },
  { value: 'highlight', label: 'Highlight' },
  { value: 'product', label: 'Product' },
  { value: 'recipe', label: 'Recipe' },
]

const DATE_PRESETS: Array<{ value: DatePreset; label: string }> = [
  { value: 'all', label: 'All time' },
  { value: 'today', label: 'Today' },
  { value: 'week', label: 'This week' },
  { value: 'month', label: 'This month' },
]

const DATE_CUTOFFS: Partial<Record<DatePreset, number>> = {
  week: 7 * 86_400_000,
  month: 30 * 86_400_000,
}

function getDateCutoff(preset: DatePreset): number {
  if (preset === 'all') return 0
  if (preset === 'today') {
    // Use local midnight so "today" matches the calendar day, not a rolling 24h window.
    const d = new Date()
    d.setHours(0, 0, 0, 0)
    return d.getTime()
  }
  return Date.now() - (DATE_CUTOFFS[preset] ?? 0)
}

function applyFilters(items: GridItem[], filters: Filters): GridItem[] {
  const cutoff = getDateCutoff(filters.datePreset)
  return items.filter((item) => {
    if (item.pinned === 1) return false // pinned items shown in strip only
    if (filters.item_type !== null && item.item_type !== filters.item_type) return false
    if (filters.datePreset !== 'all' && item.created_at < cutoff) return false
    if (filters.dominantColor || filters.clipLabel) {
      const meta: Record<string, unknown> = item.metadata_json
        ? (JSON.parse(item.metadata_json) as Record<string, unknown>)
        : {}
      if (filters.dominantColor && meta.dominant_color !== filters.dominantColor) return false
      if (
        filters.clipLabel &&
        !(
          Array.isArray(meta.clip_labels) &&
          (meta.clip_labels as string[]).includes(filters.clipLabel)
        )
      )
        return false
    }
    return true
  })
}

/** Extract distinct dominant colors from items that have visual metadata. */
function extractColors(items: GridItem[]): string[] {
  const seen = new Set<string>()
  for (const item of items) {
    if (!item.metadata_json) continue
    try {
      const meta = JSON.parse(item.metadata_json) as Record<string, unknown>
      if (typeof meta.dominant_color === 'string' && meta.dominant_color !== 'unknown') {
        seen.add(meta.dominant_color)
      }
    } catch {
      // ignore
    }
  }
  return Array.from(seen).sort()
}

/** Extract top clip_labels across visible items. */
function extractLabels(items: GridItem[]): string[] {
  const counts = new Map<string, number>()
  for (const item of items) {
    if (!item.metadata_json) continue
    try {
      const meta = JSON.parse(item.metadata_json) as Record<string, unknown>
      if (Array.isArray(meta.clip_labels)) {
        for (const label of meta.clip_labels as string[]) {
          counts.set(label, (counts.get(label) ?? 0) + 1)
        }
      }
    } catch {
      // ignore
    }
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, UI_CLIP_LABELS_DISPLAY_LIMIT)
    .map(([label]) => label)
}

// ─── Pinned strip ─────────────────────────────────────────────────────────────

function PinnedCard({
  item,
  onClick,
  onUnpin,
}: {
  item: GridItem
  onClick: () => void
  onUnpin: () => void
}) {
  return (
    <div
      class="shrink-0 w-24 rounded-lg border border-border bg-surface p-2 text-left
             hover:border-accent transition-colors duration-fast ease-smooth relative group"
    >
      <button
        onClick={(e) => {
          e.stopPropagation()
          onUnpin()
        }}
        title="Unpin"
        class="absolute top-1 right-1 opacity-0 group-hover:opacity-100 rounded p-0.5
               text-text-tertiary hover:text-error transition-all duration-fast ease-smooth text-xs"
      >
        ✕
      </button>
      <button onClick={onClick} class="w-full text-left">
        <p class="text-xs text-text-tertiary mb-0.5 capitalize">{item.item_type}</p>
        <p class="text-xs font-medium text-text-primary line-clamp-2 leading-snug pr-3">
          {item.title}
        </p>
      </button>
    </div>
  )
}

// ─── Grid view ────────────────────────────────────────────────────────────────

type Props = {
  items: GridItem[]
  pinnedItems: GridItem[]
  filters: Filters
  loading: boolean
  searchQuery: string
  searchResults: SearchResultItem[] | null
  searching: boolean
  onFiltersChange: (f: Filters) => void
  onSearchChange: (q: string) => void
  onOpenDetail: (id: number) => void
  onPin: (id: number, currentlyPinned: boolean) => void
  onRetry: (id: number) => void
  onDelete: (id: number) => void
}

export function GridView({
  items,
  pinnedItems,
  filters,
  loading,
  searchQuery,
  searchResults,
  searching,
  onFiltersChange,
  onSearchChange,
  onOpenDetail,
  onPin,
  onRetry,
  onDelete,
}: Props) {
  const isSearchMode = searchQuery.trim().length > 0
  const filtered = isSearchMode ? [] : applyFilters(items, filters)
  const rawSearchResults = searchResults ?? []
  const filteredSearchResults =
    filters.dominantColor || filters.clipLabel
      ? applyFilters(rawSearchResults as GridItem[], {
          ...filters,
          item_type: null,
          datePreset: 'all',
        })
      : rawSearchResults
  const displayItems: GridItem[] = isSearchMode ? filteredSearchResults : filtered

  return (
    <div class="flex flex-col h-full">
      {/* Search input */}
      <div class="px-4 py-2 border-b border-border shrink-0">
        <input
          type="search"
          value={searchQuery}
          onInput={(e) => onSearchChange((e.target as HTMLInputElement).value)}
          placeholder="Search saved items…"
          class="w-full rounded-md border border-border bg-surface px-3 py-1.5 text-sm
                 text-text-primary placeholder:text-text-tertiary
                 focus:border-accent focus:outline-none transition-colors duration-fast ease-smooth"
        />
      </div>

      {/* Type filter chips */}
      <div class="flex gap-1.5 px-4 py-2 overflow-x-auto border-b border-border shrink-0">
        {TYPE_FILTERS.map(({ value, label }) => {
          const active = filters.item_type === value
          return (
            <button
              key={label}
              onClick={() => onFiltersChange({ ...filters, item_type: value })}
              class={[
                'shrink-0 rounded-full px-3 py-1 text-xs font-medium border transition-colors duration-fast ease-smooth',
                active
                  ? 'bg-accent-subtle text-accent border-accent'
                  : 'border-border text-text-secondary hover:border-border-strong',
              ].join(' ')}
            >
              {label}
            </button>
          )
        })}
      </div>

      {/* Date preset */}
      <div class="flex items-center gap-2 px-4 py-1.5 border-b border-border shrink-0">
        <span class="text-xs text-text-tertiary shrink-0">Date:</span>
        <select
          value={filters.datePreset}
          onChange={(e) =>
            onFiltersChange({
              ...filters,
              datePreset: (e.target as HTMLSelectElement).value as DatePreset,
            })
          }
          class="text-xs border border-border rounded px-2 py-0.5 bg-surface text-text-secondary
                 focus:border-accent focus:outline-none transition-colors duration-fast ease-smooth"
        >
          {DATE_PRESETS.map(({ value, label }) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </div>

      {/* Visual filters — color and label chips from metadata_json (images only) */}
      {(() => {
        const sourceItems = isSearchMode ? (searchResults ?? []) : items
        const colors = extractColors(sourceItems)
        const labels = extractLabels(sourceItems)
        if (colors.length === 0 && labels.length === 0) return null
        return (
          <div class="flex flex-wrap gap-1.5 px-4 py-2 border-b border-border shrink-0">
            {colors.map((color) => {
              const active = filters.dominantColor === color
              return (
                <button
                  key={color}
                  onClick={() =>
                    onFiltersChange({ ...filters, dominantColor: active ? null : color })
                  }
                  class={[
                    'shrink-0 rounded-full px-2.5 py-0.5 text-xs border transition-colors duration-fast ease-smooth capitalize',
                    active
                      ? 'bg-accent-subtle text-accent border-accent'
                      : 'border-border text-text-secondary hover:border-border-strong',
                  ].join(' ')}
                >
                  {color}
                </button>
              )
            })}
            {labels.map((label) => {
              const active = filters.clipLabel === label
              return (
                <button
                  key={label}
                  onClick={() => onFiltersChange({ ...filters, clipLabel: active ? null : label })}
                  class={[
                    'shrink-0 rounded-full px-2.5 py-0.5 text-xs border transition-colors duration-fast ease-smooth capitalize',
                    active
                      ? 'bg-accent-subtle text-accent border-accent'
                      : 'border-border text-text-secondary hover:border-border-strong',
                  ].join(' ')}
                >
                  {label}
                </button>
              )
            })}
          </div>
        )
      })()}

      {/* Scrollable content */}
      <div class="flex-1 overflow-y-auto">
        {/* Top of Mind pinned strip — hidden during search */}
        {!isSearchMode && pinnedItems.length > 0 && (
          <section class="px-4 py-3 border-b border-border">
            <p class="text-xs font-medium text-text-tertiary uppercase tracking-wide mb-2">
              📌 Top of Mind
            </p>
            <div class="flex gap-2 overflow-x-auto pb-1">
              {pinnedItems.map((item) => (
                <PinnedCard
                  key={item.id}
                  item={item}
                  onClick={() => onOpenDetail(item.id)}
                  onUnpin={() => onPin(item.id, true)}
                />
              ))}
            </div>
          </section>
        )}

        {/* Items list */}
        {(loading && !isSearchMode) || searching ? (
          <div class="flex items-center justify-center py-16">
            <p class="text-sm text-text-tertiary animate-pulse-soft">
              {searching ? 'Searching…' : 'Loading…'}
            </p>
          </div>
        ) : displayItems.length === 0 ? (
          <div class="flex flex-col items-center justify-center py-16 px-6 text-center gap-2">
            <p class="text-sm font-medium text-text-secondary">
              {isSearchMode
                ? 'No results'
                : items.length === 0
                  ? 'Nothing saved yet'
                  : 'No items match your filters'}
            </p>
            <p class="text-xs text-text-tertiary">
              {isSearchMode
                ? 'Try different keywords or remove filters'
                : items.length === 0
                  ? 'Right-click a page or image and choose "Save … to Reverie"'
                  : 'Try a different type or date range'}
            </p>
          </div>
        ) : (
          <ul class="flex flex-col gap-2 p-4">
            {displayItems.map((item) => (
              <ItemCard
                key={item.id}
                item={item}
                onOpen={() => onOpenDetail(item.id)}
                onPin={() => onPin(item.id, item.pinned === 1)}
                onRetry={() => onRetry(item.id)}
                onDelete={() => onDelete(item.id)}
              />
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
