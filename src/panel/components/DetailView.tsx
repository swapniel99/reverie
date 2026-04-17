import { useEffect, useRef, useState } from 'preact/hooks'
import { sendMessage } from '../../shared/messaging'
import type { Item, ItemType } from '../../offscreen/db'
import type {
  VideoMetadata,
  ProductMetadata,
  RecipeMetadata,
  ImageMetadata,
  HighlightMetadata,
} from '../../shared/metadata'
import { TagEditor } from './TagEditor'
import type { ThemeMode } from '../hooks/useTheme'

// ─── Helpers ─────────────────────────────────────────────────────────────────

const TYPE_LABEL: Record<ItemType, string> = {
  article: 'Article',
  image: 'Image',
  video: 'Video',
  product: 'Product',
  recipe: 'Recipe',
  highlight: 'Highlight',
}

function formatDate(ts: number): string {
  return new Date(ts).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}

function domain(url: string | null): string {
  if (!url) return ''
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

// ─── Type-specific body components ───────────────────────────────────────────

function ArticleBody({ item, themeMode }: { item: Item; themeMode: ThemeMode }) {
  if (item.cleaned_html) {
    // Determine effective darkness based on mode and system preference
    const isDark =
      themeMode === 'dark' ||
      (themeMode === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)

    // Match variables in tokens.css for consistency
    const bg = isDark ? '#09090b' : '#fafafa'
    const text = isDark ? '#fafafa' : '#18181b'
    const border = isDark ? '#27272a' : '#e4e4e7'
    const muted = isDark ? '#a1a1aa' : '#71717a'

    const srcdoc = `<!doctype html><html><head>
<meta charset="UTF-8">
<base target="_blank">
<style>
  body{font-family:system-ui,-apple-system,sans-serif;font-size:15px;line-height:1.7;
       color:${text}; background-color:${bg}; padding:16px;margin:0;word-wrap:break-word;}
  img{max-width:100%;height:auto;border-radius:4px;}
  a{color:#8b5cf6;}
  pre{overflow-x:auto; background-color:${isDark ? '#18181b' : '#f4f4f5'}; padding:12px; border-radius:8px;}
  blockquote{border-left:3px solid ${border};margin-left:0;padding-left:1em;color:${muted};}
  p{margin:0 0 1em 0;}
</style>
</head><body>${item.cleaned_html}</body></html>`

    return (
      <iframe
        srcdoc={srcdoc}
        sandbox="allow-same-origin allow-popups"
        class={`w-full border-0 rounded transition-colors duration-fast ${isDark ? 'bg-surface' : 'bg-white'}`}
        style="height:500px"
        title="Article content"
      />
    )
  }
  if (item.plain_text) {
    return (
      <p class="text-sm text-text-primary whitespace-pre-wrap leading-relaxed">{item.plain_text}</p>
    )
  }
  return <p class="text-sm text-text-tertiary italic">No content available.</p>
}

function ImageBody({ item }: { item: Item }) {
  const meta = item.metadata_json
    ? (JSON.parse(item.metadata_json) as ImageMetadata & { screenshot_data_url?: string })
    : null
  const src = meta?.screenshot_data_url ?? item.source_url
  if (!src) return <p class="text-sm text-text-tertiary italic">No image available.</p>
  return <img src={src} alt={item.title} class="w-full rounded object-contain max-h-96" />
}

function HighlightBody({ item }: { item: Item }) {
  const meta = item.metadata_json ? (JSON.parse(item.metadata_json) as HighlightMetadata) : null
  return (
    <div class="space-y-3">
      <blockquote class="border-l-4 border-accent pl-4 py-1 text-text-primary italic text-sm leading-relaxed">
        {item.plain_text || <span class="text-text-tertiary">No text captured.</span>}
      </blockquote>
      {meta?.surrounding_context && (
        <p class="text-xs text-text-tertiary">Context: {meta.surrounding_context}</p>
      )}
    </div>
  )
}

function VideoBody({ item }: { item: Item }) {
  const meta = item.metadata_json ? (JSON.parse(item.metadata_json) as VideoMetadata) : null
  return (
    <div class="space-y-3">
      {item.source_url ? (
        <a
          href={item.source_url}
          target="_blank"
          rel="noreferrer"
          class="block group relative w-full aspect-video bg-bg-secondary rounded overflow-hidden"
        >
          {(() => {
            const ytId = item.source_url.match(
              /(?:youtube\.com\/(?:[^/]+\/.+\/|(?:v|e(?:mbed)?)\/|.*[?&]v=)|youtu\.be\/)([^"&?/\s]{11})/
            )?.[1]
            const thumbnailSrc = ytId
              ? `https://img.youtube.com/vi/${ytId}/maxresdefault.jpg`
              : meta?.og_image
            let hostname: string | null = null
            try {
              hostname = new URL(item.source_url).hostname.replace(/^www\./, '')
            } catch {
              // malformed URL — leave null
            }
            return (
              <>
                {thumbnailSrc && (
                  <img
                    src={thumbnailSrc}
                    alt={item.title}
                    class="w-full h-full object-cover transition-transform duration-slow group-hover:scale-105"
                    onError={(e) => {
                      if (ytId && (e.target as HTMLImageElement).src.includes('maxresdefault')) {
                        ;(e.target as HTMLImageElement).src =
                          `https://img.youtube.com/vi/${ytId}/0.jpg`
                      } else {
                        ;(e.target as HTMLImageElement).style.display = 'none'
                      }
                    }}
                  />
                )}
                <div class="absolute inset-0 flex items-center justify-center bg-black/20 group-hover:bg-black/30 transition-colors">
                  <div class="w-16 h-16 bg-accent/90 text-white rounded-full flex items-center justify-center shadow-lg group-hover:bg-accent group-hover:scale-110 transition-all duration-fast">
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 24 24"
                      fill="currentColor"
                      class="w-8 h-8 ml-1"
                    >
                      <path
                        fill-rule="evenodd"
                        d="M4.5 5.653c0-1.426 1.529-2.33 2.779-1.643l11.54 6.348c1.295.712 1.295 2.573 0 3.285L7.28 19.991c-1.25.687-2.779-.217-2.779-1.643V5.653z"
                        clip-rule="evenodd"
                      />
                    </svg>
                  </div>
                </div>
                <div class="absolute bottom-3 right-3 bg-black/60 text-white text-[10px] px-2 py-0.5 rounded backdrop-blur-sm">
                  {hostname ? `Watch on ${hostname} ↗` : 'Watch ↗'}
                </div>
              </>
            )
          })()}
        </a>
      ) : (
        <div class="w-full aspect-video bg-bg-secondary rounded flex items-center justify-center text-text-tertiary text-xs italic">
          No video URL available
        </div>
      )}
      {meta?.description && (
        <p class="text-sm text-text-secondary leading-relaxed">{meta.description}</p>
      )}
      <dl class="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
        {meta?.channel_name && (
          <>
            <dt class="text-text-tertiary">Channel</dt>
            <dd class="text-text-primary">{meta.channel_name}</dd>
          </>
        )}
        {meta?.upload_date && (
          <>
            <dt class="text-text-tertiary">Uploaded</dt>
            <dd class="text-text-primary">
              {(() => {
                try {
                  return new Date(meta.upload_date!).toLocaleDateString(undefined, {
                    year: 'numeric',
                    month: 'short',
                    day: 'numeric',
                  })
                } catch {
                  return meta.upload_date
                }
              })()}
            </dd>
          </>
        )}
      </dl>
    </div>
  )
}

function ProductBody({ item }: { item: Item }) {
  const meta = item.metadata_json ? (JSON.parse(item.metadata_json) as ProductMetadata) : null
  return (
    <div class="space-y-3">
      {meta?.og_image && (
        <img src={meta.og_image} alt={item.title} class="w-full rounded object-contain max-h-48" />
      )}
      {meta?.description && (
        <p class="text-sm text-text-secondary leading-relaxed">{meta.description}</p>
      )}
      <dl class="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
        {meta?.price !== undefined && (
          <>
            <dt class="text-text-tertiary">Price</dt>
            <dd class="text-text-primary font-medium">
              {meta.currency ?? ''}
              {meta.price}
            </dd>
          </>
        )}
        {meta?.brand && (
          <>
            <dt class="text-text-tertiary">Brand</dt>
            <dd class="text-text-primary">{meta.brand}</dd>
          </>
        )}
        {meta?.availability && (
          <>
            <dt class="text-text-tertiary">Availability</dt>
            <dd class="text-text-primary">{meta.availability}</dd>
          </>
        )}
        {meta?.rating !== undefined && (
          <>
            <dt class="text-text-tertiary">Rating</dt>
            <dd class="text-text-primary">
              {meta.rating}/5
              {meta.review_count !== undefined && ` (${meta.review_count} reviews)`}
            </dd>
          </>
        )}
      </dl>
    </div>
  )
}

function RecipeBody({ item }: { item: Item }) {
  const meta = item.metadata_json ? (JSON.parse(item.metadata_json) as RecipeMetadata) : null
  return (
    <div class="space-y-4">
      {meta?.description && (
        <p class="text-sm text-text-secondary leading-relaxed">{meta.description}</p>
      )}
      <dl class="flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {meta?.prep_time && (
          <>
            <dt class="text-text-tertiary">Prep</dt>
            <dd class="text-text-primary">{meta.prep_time}</dd>
          </>
        )}
        {meta?.cook_time && (
          <>
            <dt class="text-text-tertiary">Cook</dt>
            <dd class="text-text-primary">{meta.cook_time}</dd>
          </>
        )}
        {meta?.yield && (
          <>
            <dt class="text-text-tertiary">Serves</dt>
            <dd class="text-text-primary">{meta.yield}</dd>
          </>
        )}
        {meta?.calories !== undefined && (
          <>
            <dt class="text-text-tertiary">Cal</dt>
            <dd class="text-text-primary">{meta.calories}</dd>
          </>
        )}
      </dl>
      {meta?.ingredients && meta.ingredients.length > 0 && (
        <div>
          <p class="text-xs font-semibold text-text-secondary uppercase tracking-wide mb-1">
            Ingredients
          </p>
          <ul class="space-y-0.5 text-sm text-text-primary">
            {meta.ingredients.map((ing, i) => (
              <li key={i} class="flex gap-2">
                <span class="text-text-tertiary shrink-0">·</span>
                {ing}
              </li>
            ))}
          </ul>
        </div>
      )}
      {meta?.instructions && meta.instructions.length > 0 && (
        <div>
          <p class="text-xs font-semibold text-text-secondary uppercase tracking-wide mb-1">
            Instructions
          </p>
          <ol class="space-y-2 text-sm text-text-primary">
            {meta.instructions.map((step, i) => (
              <li key={i} class="flex gap-2">
                <span class="text-text-tertiary shrink-0 font-medium">{i + 1}.</span>
                {step}
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  )
}

// ─── Detail view ─────────────────────────────────────────────────────────────

type Props = {
  itemId: number
  themeMode: ThemeMode
  onBack: () => void
  onOpenFocus: (itemId: number) => void
  onPinChange: (itemId: number, pinned: boolean) => void
  onTagsChange: (itemId: number, newTags: string[]) => void
  onTitleChange?: (itemId: number, newTitle: string) => void
}

export function DetailView({
  itemId,
  themeMode,
  onBack,
  onOpenFocus,
  onPinChange,
  onTagsChange,
  onTitleChange,
}: Props) {
  const [item, setItem] = useState<Item | null>(null)
  const [tags, setTags] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [pinBusy, setPinBusy] = useState(false)
  const [editingTitle, setEditingTitle] = useState(false)
  const [titleDraft, setTitleDraft] = useState('')
  const titleInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setLoading(true)
    setItem(null)

    Promise.all([
      sendMessage<Item, { id: number }>('db.items.get', { id: itemId }),
      sendMessage<string[], { id: number }>('db.items.getTags', { id: itemId }),
    ])
      .then(([itemRes, tagsRes]) => {
        setItem(itemRes.payload as Item)
        setTags(tagsRes.payload as string[])
      })
      .catch((err: Error) => console.error('[DetailView] load failed:', err))
      .finally(() => setLoading(false))
  }, [itemId])

  async function handleTogglePin() {
    if (!item) return
    setPinBusy(true)
    try {
      const newPinned = item.pinned !== 1
      await sendMessage('db.items.setPinned', { id: itemId, pinned: newPinned })
      setItem((prev) => (prev ? { ...prev, pinned: newPinned ? 1 : 0 } : prev))
      onPinChange(itemId, newPinned)
    } catch (err) {
      console.error('[DetailView] pin failed:', err)
    } finally {
      setPinBusy(false)
    }
  }

  async function handleAddTag(name: string) {
    await sendMessage('db.items.addTag', { itemId, tagName: name })
    const next = [...tags, name].sort()
    setTags(next)
    onTagsChange(itemId, next)
  }

  async function handleRemoveTag(name: string) {
    await sendMessage('db.items.removeTag', { itemId, tagName: name })
    const next = tags.filter((t) => t !== name)
    setTags(next)
    onTagsChange(itemId, next)
  }

  function startEditTitle() {
    if (!item) return
    setTitleDraft(item.title)
    setEditingTitle(true)
    setTimeout(() => titleInputRef.current?.select(), 0)
  }

  async function commitTitle() {
    const trimmed = titleDraft.trim()
    if (!trimmed || !item || trimmed === item.title) {
      setEditingTitle(false)
      return
    }
    setItem((prev) => (prev ? { ...prev, title: trimmed } : prev))
    onTitleChange?.(itemId, trimmed)
    setEditingTitle(false)
    await sendMessage('db.items.update', { id: itemId, fields: { title: trimmed } })
  }

  function handleTitleKeyDown(e: KeyboardEvent) {
    if (e.key === 'Enter') commitTitle()
    if (e.key === 'Escape') setEditingTitle(false)
  }

  if (loading) {
    return (
      <div class="flex flex-col h-full">
        <header class="flex items-center gap-2 px-4 h-12 border-b border-border shrink-0">
          <button onClick={onBack} class="text-sm text-text-secondary hover:text-text-primary">
            ← Back
          </button>
        </header>
        <div class="flex-1 flex items-center justify-center">
          <p class="text-sm text-text-tertiary animate-pulse-soft">Loading…</p>
        </div>
      </div>
    )
  }

  if (!item) {
    return (
      <div class="flex flex-col h-full">
        <header class="flex items-center gap-2 px-4 h-12 border-b border-border shrink-0">
          <button onClick={onBack} class="text-sm text-text-secondary hover:text-text-primary">
            ← Back
          </button>
        </header>
        <div class="flex-1 flex items-center justify-center">
          <p class="text-sm text-error">Item not found.</p>
        </div>
      </div>
    )
  }

  const canFocus = item.item_type === 'article' || item.item_type === 'highlight'
  const pinned = item.pinned === 1

  return (
    <div class="flex flex-col h-full">
      {/* Sticky header */}
      <header class="flex items-center gap-2 px-4 py-2 border-b border-border shrink-0 bg-bg">
        <button
          onClick={onBack}
          class="text-sm text-text-secondary hover:text-text-primary transition-colors duration-fast ease-smooth shrink-0"
        >
          ← Back
        </button>
        {editingTitle ? (
          <input
            ref={titleInputRef}
            value={titleDraft}
            onInput={(e) => setTitleDraft((e.target as HTMLInputElement).value)}
            onBlur={commitTitle}
            onKeyDown={handleTitleKeyDown}
            class="flex-1 min-w-0 text-sm font-medium text-text-primary bg-surface border border-accent rounded px-1 py-0.5 outline-none"
          />
        ) : (
          <button
            onClick={startEditTitle}
            title="Edit title"
            class="flex-1 min-w-0 text-left truncate text-sm font-medium text-text-primary hover:text-accent transition-colors duration-fast"
          >
            {item.title}
          </button>
        )}
        <div class="flex items-center gap-1 shrink-0">
          <button
            onClick={handleTogglePin}
            disabled={pinBusy}
            title={pinned ? 'Unpin' : 'Pin to Top of Mind'}
            class="rounded p-1 text-text-tertiary hover:text-accent transition-colors duration-fast ease-smooth disabled:opacity-50"
          >
            {pinned ? '📌' : '🔲'}
          </button>
          {canFocus && (
            <button
              onClick={() => onOpenFocus(itemId)}
              title="Edit in Focus Mode"
              class="rounded p-1 text-text-tertiary hover:text-accent transition-colors duration-fast ease-smooth"
            >
              ✏️
            </button>
          )}
        </div>
      </header>

      {/* Scrollable body */}
      <div class="flex-1 overflow-y-auto">
        {/* Meta row */}
        <div class="flex flex-wrap items-center gap-2 px-4 pt-3 pb-2">
          <span class="rounded-full bg-accent-subtle px-2 py-0.5 text-xs font-medium text-accent">
            {TYPE_LABEL[item.item_type]}
          </span>
          {item.source_url && (
            <a
              href={item.source_url}
              target="_blank"
              rel="noreferrer"
              class="text-xs text-text-tertiary hover:text-accent truncate max-w-[180px]"
            >
              {domain(item.source_url)}
            </a>
          )}
          <span class="text-xs text-text-tertiary">{formatDate(item.created_at)}</span>
          {item.status === 'pending_embedding' && (
            <span class="rounded-full bg-accent/15 px-2 py-0.5 text-xs font-medium text-accent animate-pulse-soft">
              Indexing…
            </span>
          )}
          {item.status === 'failed' && (
            <span class="rounded-full bg-red-500/15 px-2 py-0.5 text-xs font-medium text-error">
              Failed
            </span>
          )}
        </div>

        {/* Tag editor */}
        <div class="px-4 pb-3 border-b border-border">
          <TagEditor tags={tags} onAdd={handleAddTag} onRemove={handleRemoveTag} />
        </div>

        {/* Type-specific content */}
        <div class="p-4">
          {item.item_type === 'article' && <ArticleBody item={item} themeMode={themeMode} />}
          {item.item_type === 'image' && <ImageBody item={item} />}
          {item.item_type === 'highlight' && <HighlightBody item={item} />}
          {item.item_type === 'video' && <VideoBody item={item} />}
          {item.item_type === 'product' && <ProductBody item={item} />}
          {item.item_type === 'recipe' && <RecipeBody item={item} />}
        </div>
      </div>
    </div>
  )
}
