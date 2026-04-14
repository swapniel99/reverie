import { useEffect, useState } from 'preact/hooks'

type StorageEstimate = {
  usage: number
  quota: number
  persisted: boolean | null
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

export function App() {
  const [storage, setStorage] = useState<StorageEstimate | null>(null)
  const [persisting, setPersisting] = useState(false)

  async function refreshEstimate() {
    const estimate = await navigator.storage.estimate()
    const persisted = await navigator.storage.persisted()
    setStorage({
      usage: estimate.usage ?? 0,
      quota: estimate.quota ?? 0,
      persisted,
    })
  }

  useEffect(() => {
    refreshEstimate().catch(console.error)
  }, [])

  async function handlePersist() {
    setPersisting(true)
    try {
      await navigator.storage.persist()
      await refreshEstimate()
    } finally {
      setPersisting(false)
    }
  }

  const usagePct =
    storage && storage.quota > 0
      ? Math.round((storage.usage / storage.quota) * 100)
      : null

  return (
    <div class="p-6 max-w-2xl mx-auto space-y-8">
      <div>
        <h1 class="text-2xl font-semibold tracking-tight">Reverie Settings</h1>
        <p class="mt-2 text-sm text-text-secondary">
          Storage, model, backup/restore, and privacy controls.
        </p>
      </div>

      {/* Storage section */}
      <section class="space-y-4">
        <h2 class="text-base font-semibold">Storage</h2>

        {storage ? (
          <div class="rounded border border-border bg-surface p-4 space-y-3">
            <div class="flex justify-between text-sm">
              <span class="text-text-secondary">Used</span>
              <span class="text-text-primary font-medium">
                {formatBytes(storage.usage)}
                {usagePct !== null && (
                  <span class="text-text-tertiary ml-1">({usagePct}%)</span>
                )}
              </span>
            </div>
            <div class="flex justify-between text-sm">
              <span class="text-text-secondary">Quota</span>
              <span class="text-text-primary font-medium">{formatBytes(storage.quota)}</span>
            </div>
            <div class="flex justify-between text-sm">
              <span class="text-text-secondary">Persistent</span>
              <span
                class={`font-medium ${storage.persisted ? 'text-success' : 'text-warning'}`}
              >
                {storage.persisted === null ? '—' : storage.persisted ? 'Yes' : 'No'}
              </span>
            </div>

            {storage.quota > 0 && (
              <div class="h-1.5 rounded-full bg-surface-raised overflow-hidden">
                <div
                  class="h-full rounded-full bg-accent transition-all"
                  style={{ width: `${Math.min(usagePct ?? 0, 100)}%` }}
                />
              </div>
            )}
          </div>
        ) : (
          <p class="text-sm text-text-tertiary animate-pulse-soft">Loading…</p>
        )}

        {storage && !storage.persisted && (
          <div class="space-y-2">
            <p class="text-sm text-text-secondary">
              Grant persistent storage so the browser won't evict Reverie's data under
              disk pressure.
            </p>
            <button
              onClick={handlePersist}
              disabled={persisting}
              class="rounded bg-accent px-3 py-1.5 text-sm text-accent-fg hover:bg-accent-hover disabled:opacity-50 transition-colors duration-fast ease-smooth"
            >
              {persisting ? 'Requesting…' : 'Grant Persistent Storage'}
            </button>
          </div>
        )}
      </section>
    </div>
  )
}
