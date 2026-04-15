import { useState } from 'preact/hooks'
import { sendMessage } from '../../shared/messaging'

type Props = {
  onCleared: () => void
}

export function DebugPanel({ onCleared }: Props) {
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<string | null>(null)

  async function handleClearAll() {
    if (!confirm('Wipe all saved items? This cannot be undone.')) return
    setBusy(true)
    setStatus(null)
    try {
      await sendMessage('db.items.clear', null)
      setStatus('Database wiped.')
      onCleared()
    } catch (err) {
      setStatus(`Error: ${(err as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <details class="relative text-xs">
      <summary class="cursor-pointer text-text-tertiary hover:text-text-secondary select-none">
        Debug
      </summary>
      <div class="absolute right-0 top-full z-50 mt-2 w-48 p-2 space-y-2 rounded-lg bg-surface-raised border border-border shadow-xl">
        <button
          onClick={() => void handleClearAll()}
          disabled={busy}
          class="w-full rounded border border-red-500/40 px-2 py-1 text-xs text-error
                 hover:bg-red-500/10 disabled:opacity-50
                 transition-colors duration-fast ease-smooth"
        >
          {busy ? 'Clearing…' : 'Clear all data'}
        </button>
        {status && <p class="text-text-tertiary">{status}</p>}
      </div>
    </details>
  )
}
