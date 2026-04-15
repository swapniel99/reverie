import { useState } from 'preact/hooks'

type Props = {
  tags: string[]
  onAdd: (name: string) => Promise<void>
  onRemove: (name: string) => Promise<void>
}

export function TagEditor({ tags, onAdd, onRemove }: Props) {
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)

  async function handleAdd() {
    const name = input.trim()
    if (!name || name.length > 50 || tags.includes(name)) {
      setInput('')
      return
    }
    setBusy(true)
    try {
      await onAdd(name)
      setInput('')
    } finally {
      setBusy(false)
    }
  }

  async function handleRemove(tag: string) {
    setBusy(true)
    try {
      await onRemove(tag)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div class="flex flex-wrap items-center gap-1.5">
      {tags.map((tag) => (
        <span
          key={tag}
          class="inline-flex items-center gap-1 rounded-full bg-accent-subtle px-2 py-0.5 text-xs font-medium text-accent"
        >
          {tag}
          <button
            onClick={() => handleRemove(tag)}
            disabled={busy}
            class="rounded-full hover:text-error transition-colors duration-fast ease-smooth disabled:opacity-50"
            title={`Remove tag "${tag}"`}
          >
            ×
          </button>
        </span>
      ))}
      <input
        type="text"
        value={input}
        onInput={(e) => setInput((e.target as HTMLInputElement).value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            void handleAdd()
          }
        }}
        onBlur={() => {
          if (input.trim()) void handleAdd()
        }}
        disabled={busy}
        placeholder="+ tag"
        maxLength={50}
        class="w-16 rounded border border-border bg-transparent px-2 py-0.5 text-xs text-text-secondary
               placeholder:text-text-tertiary focus:border-accent focus:outline-none
               transition-colors duration-fast ease-smooth disabled:opacity-50"
      />
    </div>
  )
}
