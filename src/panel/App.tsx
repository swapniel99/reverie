import { useEffect, useState } from 'preact/hooks'
import { sendMessage } from '../shared/messaging'
import { StreamPort } from '../shared/port'
import type { Item, ItemType } from '../offscreen/db'

// ─── Types ────────────────────────────────────────────────────────────────────

type PendingCard = {
  itemId: number
  jobId: number
  title: string
  item_type: ItemType
}

type JobStatusPayload = {
  itemId: number
  jobId: number
  title: string
  item_type: ItemType
  status: 'pending_embedding'
}

// ─── Item type badge colours ──────────────────────────────────────────────────

const TYPE_LABEL: Record<ItemType, string> = {
  article: 'Article',
  image: 'Image',
  video: 'Video',
  product: 'Product',
  recipe: 'Recipe',
  highlight: 'Highlight',
}

export function App() {
  // ── Ping test (M1) ──────────────────────────────────────────────────────────
  const [pingResult, setPingResult] = useState<string | null>(null)
  const [pinging, setPinging] = useState(false)

  async function handlePing() {
    setPinging(true)
    setPingResult(null)
    try {
      const response = await sendMessage('ping', null)
      setPingResult(response.kind) // 'pong'
    } catch (err) {
      setPingResult(`Error: ${(err as Error).message}`)
    } finally {
      setPinging(false)
    }
  }

  // ── DB round-trip test (M2) ─────────────────────────────────────────────────
  const [insertedId, setInsertedId] = useState<number | null>(null)
  const [fetchedItem, setFetchedItem] = useState<Item | null>(null)
  const [dbStatus, setDbStatus] = useState<string | null>(null)
  const [dbBusy, setDbBusy] = useState(false)

  async function handleInsert() {
    setDbBusy(true)
    setDbStatus(null)
    setFetchedItem(null)
    try {
      const res = await sendMessage<{ id: number }, object>('db.items.insert', {
        title: 'Test Article',
        item_type: 'article',
        source_url: 'https://example.com',
        plain_text: 'Hello from M2!',
      })
      const id = (res.payload as { id: number }).id
      setInsertedId(id)
      setDbStatus(`Inserted row id=${id}`)
    } catch (err) {
      setDbStatus(`Insert error: ${(err as Error).message}`)
    } finally {
      setDbBusy(false)
    }
  }

  async function handleFetch() {
    if (insertedId === null) return
    setDbBusy(true)
    setDbStatus(null)
    try {
      const res = await sendMessage<Item | null, { id: number }>('db.items.get', {
        id: insertedId,
      })
      const item = res.payload as Item | null
      setFetchedItem(item)
      setDbStatus(item ? `Fetched: "${item.title}"` : 'Not found')
    } catch (err) {
      setDbStatus(`Fetch error: ${(err as Error).message}`)
    } finally {
      setDbBusy(false)
    }
  }

  // ── M3 — Capture pipeline: pending cards ─────────────────────────────────────
  const [pendingCards, setPendingCards] = useState<PendingCard[]>([])
  const [debugInfo, setDebugInfo] = useState<string>('')

  // Fetch and refresh the pending items list from the database.
  async function refreshPendingItems() {
    try {
      const res = await sendMessage<{ id: number; title: string; item_type: ItemType }[], null>(
        'db.items.listPending',
        null
      )
      const items = res.payload as { id: number; title: string; item_type: ItemType }[]
      setDebugInfo(`Fetched ${items.length} pending items`)
      setPendingCards(
        items.map((item) => ({
          itemId: item.id,
          jobId: 0,
          title: item.title,
          item_type: item.item_type,
        }))
      )
    } catch (err) {
      console.error('[Panel] listPending failed:', err)
      setDebugInfo(`Error fetching pending: ${(err as Error).message}`)
    }
  }

  async function handleTestPhase1() {
    setDbBusy(true)
    setDbStatus(null)
    try {
      const res = await sendMessage<{ itemId: number; jobId: number }, object>('db.phase1.save', {
        title: 'Test Phase 1 Save',
        item_type: 'article',
        source_url: 'https://example.com',
        plain_text: 'Test pending item',
      })
      const { itemId, jobId } = res.payload as { itemId: number; jobId: number }
      setDbStatus(`Phase 1 saved: itemId=${itemId}, jobId=${jobId}`)
      console.log('[Panel] Phase 1 test result:', { itemId, jobId })
      // Refresh the pending items list to show the newly saved item
      await refreshPendingItems()
    } catch (err) {
      setDbStatus(`Phase 1 error: ${(err as Error).message}`)
      console.error('[Panel] Phase 1 failed:', err)
    } finally {
      setDbBusy(false)
    }
  }

  async function handleClearAll() {
    if (!confirm('Are you sure you want to wipe all items? This cannot be undone.')) return
    setDbBusy(true)
    setDbStatus(null)
    try {
      await sendMessage('db.items.clear', null)
      setDbStatus('Database wiped.')
      setInsertedId(null)
      setFetchedItem(null)
      await refreshPendingItems()
    } catch (err) {
      setDbStatus(`Clear error: ${(err as Error).message}`)
    } finally {
      setDbBusy(false)
    }
  }

  useEffect(() => {
    console.log('[Panel] M3 effect mounted')
    // On mount: fetch items already pending (saved before the panel opened).
    refreshPendingItems()

    // Real-time: new saves while the panel is open.
    const statusPort = new StreamPort('job-status')
    statusPort.onMessage<JobStatusPayload>((msg) => {
      if (msg.kind !== 'job.status') return
      console.log('[Panel] job.status received:', msg.payload)
      setDebugInfo(`New job.status: ${msg.payload.title}`)
      const { itemId, jobId, title, item_type } = msg.payload
      setPendingCards((prev) => {
        if (prev.some((c) => c.itemId === itemId)) return prev
        return [{ itemId, jobId, title, item_type }, ...prev]
      })
    })

    // Debug errors from the background service worker
    const debugPort = new StreamPort('debug')
    debugPort.onMessage<{ message: string }>((msg) => {
      if (msg.kind !== 'debug.error') return
      console.error('[Panel] debug.error:', msg.payload.message)
      setDebugInfo(`❌ ${msg.payload.message}`)
    })

    return () => {
      statusPort.disconnect()
      debugPort.disconnect()
    }
  }, [])

  return (
    <div class="p-4 space-y-6">
      <div>
        <h1 class="text-xl font-semibold tracking-tight">Reverie</h1>
        <p class="mt-1 text-sm text-text-secondary">Your saved items will appear here.</p>
      </div>

      {/* Debug info (temporary) */}
      {debugInfo && (
        <div class="bg-surface-raised rounded p-2 text-xs text-text-secondary border border-border">
          {debugInfo}
        </div>
      )}

      {/* M3 — Pending capture cards */}
      {pendingCards.length > 0 && (
        <section class="space-y-2">
          <p class="text-xs font-medium text-text-tertiary uppercase tracking-wide">
            M3 — Captured items
          </p>
          <ul class="space-y-2">
            {pendingCards.map((card) => (
              <li
                key={card.itemId}
                class="flex items-start gap-3 rounded-lg border border-border bg-surface p-3 animate-fade-in"
              >
                <div class="min-w-0 flex-1">
                  <p class="truncate text-sm font-medium text-text-primary">{card.title}</p>
                  <p class="mt-0.5 text-xs text-text-tertiary">{TYPE_LABEL[card.item_type]}</p>
                </div>
                <span class="shrink-0 rounded-full bg-accent/15 px-2 py-0.5 text-xs font-medium text-accent">
                  Indexing…
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* M1 ping test */}
      <section class="space-y-2">
        <p class="text-xs font-medium text-text-tertiary uppercase tracking-wide">M1 — Messaging</p>
        <div class="flex items-center gap-3">
          <button
            onClick={handlePing}
            disabled={pinging}
            class="rounded bg-accent px-3 py-1.5 text-sm text-accent-fg hover:bg-accent-hover disabled:opacity-50 transition-colors duration-fast ease-smooth"
          >
            {pinging ? 'Pinging…' : 'Ping Offscreen'}
          </button>
          {pingResult !== null && (
            <span class="text-sm text-text-primary animate-fade-in" data-testid="ping-result">
              {pingResult}
            </span>
          )}
        </div>
      </section>

      {/* M2 DB round-trip test */}
      <section class="space-y-2">
        <p class="text-xs font-medium text-text-tertiary uppercase tracking-wide">M2 — Storage</p>
        <div class="flex items-center gap-3 flex-wrap">
          <button
            onClick={handleInsert}
            disabled={dbBusy}
            class="rounded bg-accent px-3 py-1.5 text-sm text-accent-fg hover:bg-accent-hover disabled:opacity-50 transition-colors duration-fast ease-smooth"
          >
            {dbBusy ? 'Working…' : 'Insert test row'}
          </button>
          <button
            onClick={handleFetch}
            disabled={dbBusy || insertedId === null}
            class="rounded border border-border px-3 py-1.5 text-sm text-text-primary hover:bg-surface-raised disabled:opacity-40 transition-colors duration-fast ease-smooth"
          >
            Fetch row {insertedId !== null ? `(id=${insertedId})` : ''}
          </button>
        </div>
        {dbStatus !== null && (
          <p class="text-sm text-text-primary animate-fade-in" data-testid="db-status">
            {dbStatus}
          </p>
        )}
        {fetchedItem !== null && (
          <pre class="text-xs bg-surface rounded p-2 overflow-auto animate-fade-in">
            {JSON.stringify(fetchedItem, null, 2)}
          </pre>
        )}
      </section>

      {/* M3 test: Phase 1 save */}
      <section class="space-y-2">
        <p class="text-xs font-medium text-text-tertiary uppercase tracking-wide">
          M3 — Test Phase 1
        </p>
        <div class="flex items-center gap-3 flex-wrap">
          <button
            onClick={handleTestPhase1}
            disabled={dbBusy}
            class="rounded bg-accent px-3 py-1.5 text-sm text-accent-fg hover:bg-accent-hover disabled:opacity-50 transition-colors duration-fast ease-smooth"
          >
            {dbBusy ? 'Saving…' : 'Test Phase 1 Save'}
          </button>
          <button
            onClick={handleClearAll}
            disabled={dbBusy}
            class="rounded border border-red-500/50 px-3 py-1.5 text-sm text-red-500 hover:bg-red-500/10 disabled:opacity-40 transition-colors duration-fast ease-smooth"
          >
            Clear All
          </button>
        </div>
        <p class="text-xs text-text-secondary">
          If this works, the debug message above should update to show "Fetched 1 pending items"
        </p>
      </section>
    </div>
  )
}
