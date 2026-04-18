import type { GridItem, ItemType } from '../../offscreen/db'
import { ItemCard } from './ItemCard'

// ─── Types ────────────────────────────────────────────────────────────────────

export type DatePreset = 'all' | 'today' | 'week' | 'month'

export type Filters = {
  item_type: ItemType | null
  datePreset: DatePreset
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
    return true
  })
}

// ─── Pinned strip ─────────────────────────────────────────────────────────────

function PinnedCard({ item, onClick }: { item: GridItem; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      class="shrink-0 w-24 rounded-lg border border-border bg-surface p-2 text-left
             hover:border-accent transition-colors duration-fast ease-smooth"
    >
      <p class="text-xs text-text-tertiary mb-0.5 capitalize">{item.item_type}</p>
      <p class="text-xs font-medium text-text-primary line-clamp-2 leading-snug">{item.title}</p>
    </button>
  )
}

// ─── Grid view ────────────────────────────────────────────────────────────────

type Props = {
  items: GridItem[]
  pinnedItems: GridItem[]
  filters: Filters
  loading: boolean
  onFiltersChange: (f: Filters) => void
  onOpenDetail: (id: number) => void
  onPin: (id: number, currentlyPinned: boolean) => void
  onRetry: (id: number) => void
}

export function GridView({
  items,
  pinnedItems,
  filters,
  loading,
  onFiltersChange,
  onOpenDetail,
  onPin,
  onRetry,
}: Props) {
  const filtered = applyFilters(items, filters)

  return (
    <div class="flex flex-col h-full">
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

      {/* Scrollable content */}
      <div class="flex-1 overflow-y-auto">
        {/* Top of Mind pinned strip */}
        {pinnedItems.length > 0 && (
          <section class="px-4 py-3 border-b border-border">
            <p class="text-xs font-medium text-text-tertiary uppercase tracking-wide mb-2">
              📌 Top of Mind
            </p>
            <div class="flex gap-2 overflow-x-auto pb-1">
              {pinnedItems.map((item) => (
                <PinnedCard key={item.id} item={item} onClick={() => onOpenDetail(item.id)} />
              ))}
            </div>
          </section>
        )}

        {/* Items list */}
        {loading ? (
          <div class="flex items-center justify-center py-16">
            <p class="text-sm text-text-tertiary animate-pulse-soft">Loading…</p>
          </div>
        ) : filtered.length === 0 ? (
          <div class="flex flex-col items-center justify-center py-16 px-6 text-center gap-2">
            <p class="text-sm font-medium text-text-secondary">
              {items.length === 0 ? 'Nothing saved yet' : 'No items match your filters'}
            </p>
            <p class="text-xs text-text-tertiary">
              {items.length === 0
                ? 'Right-click a page or image and choose "Save … to Reverie"'
                : 'Try a different type or date range'}
            </p>
          </div>
        ) : (
          <ul class="flex flex-col gap-2 p-4">
            {filtered.map((item) => (
              <ItemCard
                key={item.id}
                item={item}
                onOpen={() => onOpenDetail(item.id)}
                onPin={() => onPin(item.id, item.pinned === 1)}
                onRetry={() => onRetry(item.id)}
              />
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
