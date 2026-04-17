import { useEffect, useState } from 'preact/hooks'
import { sendMessage } from '../shared/messaging'
import { StreamPort } from '../shared/port'
import type { GridItem, ItemType } from '../offscreen/db'
import { GridView } from './components/GridView'
import { DetailView } from './components/DetailView'
import { FocusMode } from './components/FocusMode'
import { DebugPanel } from './components/DebugPanel'
import { ThemeToggle } from './components/ThemeToggle'
import { useTheme } from './hooks/useTheme'
import type { Filters } from './components/GridView'

// ─── Types ────────────────────────────────────────────────────────────────────

type View =
  | { kind: 'grid' }
  | { kind: 'detail'; itemId: number }
  | { kind: 'focus'; itemId: number }

type JobStatusPayload = {
  itemId: number
  jobId: number
  title: string
  item_type: ItemType
  status: 'pending_embedding' | 'indexed' | 'failed'
}

// ─── App ──────────────────────────────────────────────────────────────────────

export function App() {
  const { mode, setThemeMode } = useTheme()
  const [view, setView] = useState<View>({ kind: 'grid' })
  const [items, setItems] = useState<GridItem[]>([])
  const [pinnedItems, setPinnedItems] = useState<GridItem[]>([])
  const [filters, setFilters] = useState<Filters>({ item_type: null, datePreset: 'all' })
  const [loading, setLoading] = useState(true)

  // ── Data loading ───────────────────────────────────────────────────────────

  async function loadItems() {
    try {
      const res = await sendMessage<GridItem[], null>('db.items.list', null)
      setItems(res.payload as GridItem[])
    } catch (err) {
      console.error('[Panel] Failed to load items:', err)
    }
  }

  async function loadPinned() {
    try {
      const res = await sendMessage<GridItem[], null>('db.items.listPinned', null)
      setPinnedItems(res.payload as GridItem[])
    } catch (err) {
      console.error('[Panel] Failed to load pinned items:', err)
    }
  }

  async function refreshAll() {
    await Promise.all([loadItems(), loadPinned()])
  }

  useEffect(() => {
    setLoading(true)
    refreshAll().finally(() => setLoading(false))

    // Re-fetch when the panel becomes visible after being hidden — the service worker
    // may have suspended while another tab was active, leaving the grid stale.
    function handleVisibilityChange() {
      if (document.visibilityState === 'visible') {
        void refreshAll()
      }
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)

    // Real-time job status updates via the 'job-status' port
    const statusPort = new StreamPort('job-status')
    statusPort.onMessage<JobStatusPayload>((msg) => {
      if (msg.kind === 'panel.close') {
        window.close()
        return
      }
      if (msg.kind !== 'job.status') return
      const { itemId, status, title, item_type } = msg.payload

      if (status === 'pending_embedding') {
        // New save just landed — prepend a stub card so it appears immediately
        setItems((prev) => {
          if (prev.some((i) => i.id === itemId)) return prev
          const stub: GridItem = {
            id: itemId,
            title,
            item_type,
            status: 'pending_embedding',
            source_url: null,
            thumbnail_blob_id: null,
            tags_json: null,
            created_at: Date.now(),
            metadata_json: null,
            pinned: 0,
          }
          return [stub, ...prev]
        })
      } else {
        // indexed or failed — update status in-place
        setItems((prev) => prev.map((i) => (i.id === itemId ? { ...i, status } : i)))
      }
    })

    // Log background errors to console (not displayed in UI)
    const debugPort = new StreamPort('debug')
    debugPort.onMessage<{ message: string }>((msg) => {
      if (msg.kind === 'debug.error') {
        console.error('[Panel] debug.error:', msg.payload.message)
      }
    })

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      statusPort.disconnect()
      debugPort.disconnect()
    }
  }, [])

  // ── Pin / unpin ────────────────────────────────────────────────────────────

  async function handlePin(itemId: number, currentlyPinned: boolean) {
    const newPinned = !currentlyPinned
    try {
      await sendMessage('db.items.setPinned', { id: itemId, pinned: newPinned })
      setItems((prev) =>
        prev.map((i) => (i.id === itemId ? { ...i, pinned: newPinned ? 1 : 0 } : i))
      )
      // Refresh pinned strip
      await loadPinned()
    } catch (err) {
      console.error('[Panel] pin failed:', err)
    }
  }

  // Called by DetailView when pin state changes from within the detail panel
  function handlePinChange(itemId: number, pinned: boolean) {
    setItems((prev) => prev.map((i) => (i.id === itemId ? { ...i, pinned: pinned ? 1 : 0 } : i)))
    void loadPinned()
  }

  // Called by DetailView when tags change
  function handleTagsChange(itemId: number, newTags: string[]) {
    setItems((prev) =>
      prev.map((i) => (i.id === itemId ? { ...i, tags_json: JSON.stringify(newTags) } : i))
    )
  }

  // Called by DetailView when title is edited
  function handleTitleChange(itemId: number, newTitle: string) {
    setItems((prev) => prev.map((i) => (i.id === itemId ? { ...i, title: newTitle } : i)))
  }

  // Called by ItemCard retry button on failed items
  async function handleRetry(itemId: number) {
    try {
      await sendMessage('db.jobs.retry', { itemId })
      setItems((prev) =>
        prev.map((i) => (i.id === itemId ? { ...i, status: 'pending_embedding' } : i))
      )
    } catch (err) {
      console.error('[Panel] Retry failed:', err)
    }
  }

  // Called by FocusMode when plain_text is saved
  function handleFocusSaved(itemId: number, newText: string) {
    // The grid card doesn't display plain_text so no grid update needed,
    // but keep for future use (e.g. search results showing excerpts in M7)
    console.log('[Panel] Focus Mode saved item', itemId, 'text length:', newText.length)
  }

  // ── Navigation ─────────────────────────────────────────────────────────────

  function goToGrid() {
    setView({ kind: 'grid' })
  }

  function goToDetail(itemId: number) {
    setView({ kind: 'detail', itemId })
  }

  function goToFocus(itemId: number) {
    setView({ kind: 'focus', itemId })
  }

  // ── Render ─────────────────────────────────────────────────────────────────

  return (
    <div class="flex flex-col h-screen bg-bg overflow-hidden">
      {/* Header — always visible */}
      <header class="flex items-center justify-between px-4 h-12 border-b border-border shrink-0 bg-bg">
        <button
          onClick={goToGrid}
          class="font-semibold text-text-primary hover:text-accent transition-colors duration-fast ease-smooth"
        >
          Reverie
        </button>
        <div class="flex items-center gap-3">
          <ThemeToggle mode={mode} onModeChange={setThemeMode} />
          <DebugPanel onCleared={() => void refreshAll()} />
        </div>
      </header>

      {/* View switcher */}
      <div class="flex-1 overflow-hidden">
        {view.kind === 'grid' && (
          <GridView
            items={items}
            pinnedItems={pinnedItems}
            filters={filters}
            loading={loading}
            onFiltersChange={setFilters}
            onOpenDetail={goToDetail}
            onPin={handlePin}
            onRetry={handleRetry}
          />
        )}
        {view.kind === 'detail' && (
          <DetailView
            itemId={view.itemId}
            themeMode={mode}
            onBack={goToGrid}
            onOpenFocus={goToFocus}
            onPinChange={handlePinChange}
            onTagsChange={handleTagsChange}
            onTitleChange={handleTitleChange}
          />
        )}
        {view.kind === 'focus' && (
          <FocusMode
            itemId={view.itemId}
            onBack={() => goToDetail(view.itemId)}
            onSaved={handleFocusSaved}
          />
        )}
      </div>
    </div>
  )
}
