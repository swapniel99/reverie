import { useState } from 'preact/hooks'
import { sendMessage } from '../shared/messaging'
import type { Item } from '../offscreen/db'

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

  return (
    <div class="p-4 space-y-6">
      <div>
        <h1 class="text-xl font-semibold tracking-tight">Reverie</h1>
        <p class="mt-1 text-sm text-text-secondary">Your saved items will appear here.</p>
      </div>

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
    </div>
  )
}
