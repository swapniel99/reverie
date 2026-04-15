import type { ThemeMode } from '../hooks/useTheme'

type Props = {
  mode: ThemeMode
  onModeChange: (mode: ThemeMode) => void
}

/**
 * Premium theme switcher component.
 * Displays Light, Dark, and System options with clear icons.
 */
export function ThemeToggle({ mode, onModeChange }: Props) {
  return (
    <div class="flex items-center gap-1 p-0.5 rounded-lg bg-surface-raised border border-border">
      <button
        onClick={() => onModeChange('light')}
        title="Light Mode"
        class={`p-1 rounded-md transition-all duration-fast ease-smooth ${
          mode === 'light'
            ? 'bg-surface text-accent shadow-sm'
            : 'text-text-tertiary hover:text-text-secondary'
        }`}
      >
        <SunIcon size={14} />
      </button>
      <button
        onClick={() => onModeChange('dark')}
        title="Dark Mode"
        class={`p-1 rounded-md transition-all duration-fast ease-smooth ${
          mode === 'dark'
            ? 'bg-surface text-accent shadow-sm'
            : 'text-text-tertiary hover:text-text-secondary'
        }`}
      >
        <MoonIcon size={14} />
      </button>
      <button
        onClick={() => onModeChange('system')}
        title="System (Auto)"
        class={`p-1 rounded-md transition-all duration-fast ease-smooth ${
          mode === 'system'
            ? 'bg-surface text-accent shadow-sm'
            : 'text-text-tertiary hover:text-text-secondary'
        }`}
      >
        <MonitorIcon size={14} />
      </button>
    </div>
  )
}

function SunIcon({ size = 20 }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2" />
      <path d="M12 20v2" />
      <path d="m4.93 4.93 1.41 1.41" />
      <path d="m17.66 17.66 1.41 1.41" />
      <path d="M2 12h2" />
      <path d="M20 12h2" />
      <path d="m6.34 17.66-1.41 1.41" />
      <path d="m19.07 4.93-1.41 1.41" />
    </svg>
  )
}

function MoonIcon({ size = 20 }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
    </svg>
  )
}

function MonitorIcon({ size = 20 }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <rect width="20" height="14" x="2" y="3" rx="2" />
      <line x1="8" x2="16" y1="21" y2="21" />
      <line x1="12" x2="12" y1="17" y2="21" />
    </svg>
  )
}
