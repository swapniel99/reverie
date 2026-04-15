import { useEffect, useRef, useState } from 'preact/hooks'
import { sendMessage } from '../../shared/messaging'
import type { Item } from '../../offscreen/db'

type Props = {
  itemId: number
  onBack: () => void
  onSaved: (itemId: number, newText: string) => void
}

export function FocusMode({ itemId, onBack, onSaved }: Props) {
  const [text, setText] = useState('')
  const [title, setTitle] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [savedAt, setSavedAt] = useState<number | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const autoSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Track the most recent text value in a ref so handleBack can read it without
  // capturing a stale closure (text state changes on every keystroke).
  const textRef = useRef('')

  useEffect(() => {
    setLoading(true)
    sendMessage<Item, { id: number }>('db.items.get', { id: itemId })
      .then((res) => {
        const item = res.payload as Item
        setTitle(item.title)
        const initial = item.plain_text ?? ''
        setText(initial)
        textRef.current = initial
      })
      .catch((err: Error) => console.error('[FocusMode] load failed:', err))
      .finally(() => {
        setLoading(false)
        // Focus the textarea after load
        requestAnimationFrame(() => textareaRef.current?.focus())
      })

    return () => {
      if (autoSaveTimer.current !== null) clearTimeout(autoSaveTimer.current)
    }
  }, [itemId])

  async function save(currentText: string) {
    setSaving(true)
    try {
      await sendMessage('db.items.updatePlainText', { id: itemId, text: currentText })
      setSavedAt(Date.now())
      onSaved(itemId, currentText)
    } catch (err) {
      console.error('[FocusMode] save failed:', err)
    } finally {
      setSaving(false)
    }
  }

  function handleInput(e: Event) {
    const value = (e.target as HTMLTextAreaElement).value
    setText(value)
    textRef.current = value
    // Debounced auto-save after 2s of inactivity
    if (autoSaveTimer.current !== null) clearTimeout(autoSaveTimer.current)
    autoSaveTimer.current = setTimeout(() => void save(value), 2_000)
  }

  function handleKeyDown(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && e.key === 's') {
      e.preventDefault()
      if (autoSaveTimer.current !== null) clearTimeout(autoSaveTimer.current)
      void save(text)
    }
  }

  // Flush any pending auto-save before navigating away so keystrokes typed
  // within the 2s debounce window are never silently dropped.
  function handleBack() {
    if (autoSaveTimer.current !== null) {
      clearTimeout(autoSaveTimer.current)
      autoSaveTimer.current = null
      void save(textRef.current).then(() => onBack())
    } else {
      onBack()
    }
  }

  if (loading) {
    return (
      <div class="flex flex-col h-full">
        <header class="flex items-center gap-2 px-4 h-12 border-b border-border shrink-0">
          <button onClick={handleBack} class="text-sm text-text-secondary hover:text-text-primary">
            ← Back
          </button>
          <span class="text-sm font-medium text-text-secondary">Focus Mode</span>
        </header>
        <div class="flex-1 flex items-center justify-center">
          <p class="text-sm text-text-tertiary animate-pulse-soft">Loading…</p>
        </div>
      </div>
    )
  }

  return (
    <div class="flex flex-col h-full">
      {/* Header */}
      <header class="flex items-center gap-2 px-4 h-12 border-b border-border shrink-0 bg-bg">
        <button
          onClick={handleBack}
          class="text-sm text-text-secondary hover:text-text-primary transition-colors duration-fast ease-smooth shrink-0"
        >
          ← Back
        </button>
        <span class="flex-1 truncate text-sm font-medium text-text-primary">{title}</span>
        <div class="flex items-center gap-2 shrink-0">
          {savedAt !== null && !saving && (
            <span class="text-xs text-text-tertiary animate-fade-in">Saved</span>
          )}
          <button
            onClick={() => void save(text)}
            disabled={saving}
            class="rounded bg-accent px-3 py-1 text-xs font-medium text-accent-fg
                   hover:bg-accent-hover disabled:opacity-50
                   transition-colors duration-fast ease-smooth"
          >
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </header>

      {/* Textarea */}
      <textarea
        ref={textareaRef}
        value={text}
        onInput={handleInput}
        onKeyDown={handleKeyDown}
        placeholder="Write in plain text…"
        class="flex-1 w-full resize-none bg-bg text-text-primary text-sm font-mono
               leading-relaxed p-4 border-0 focus:outline-none"
        spellcheck={false}
      />
    </div>
  )
}
