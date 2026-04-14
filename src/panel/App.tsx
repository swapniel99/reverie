import { useState } from 'preact/hooks'
import { sendMessage } from '../shared/messaging'

export function App() {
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

  return (
    <div class="p-4">
      <h1 class="text-xl font-semibold tracking-tight">Reverie</h1>
      <p class="mt-1 text-sm text-text-secondary">Your saved items will appear here.</p>
      <div class="mt-4 flex items-center gap-3">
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
    </div>
  )
}
