import { useEffect, useState } from 'preact/hooks'

/**
 * Supported theme modes.
 * - 'light': Always use light theme.
 * - 'dark': Always use dark theme.
 * - 'system': Follow browser/OS system preference.
 */
export type ThemeMode = 'light' | 'dark' | 'system'

/**
 * Hook to manage the application theme (light/dark/system).
 * Syncs choice to chrome.storage.local and applies .dark class to <html>.
 */
export function useTheme() {
  const [mode, setMode] = useState<ThemeMode>('system')

  // 1. Initial load from storage
  useEffect(() => {
    chrome.storage.local.get(['themeMode'], (result) => {
      if (result.themeMode) {
        setMode(result.themeMode as ThemeMode)
      }
    })
  }, [])

  // 2. Apply theme class and listen for system changes
  useEffect(() => {
    const applyTheme = () => {
      const isDark =
        mode === 'dark' ||
        (mode === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)

      if (isDark) {
        document.documentElement.classList.add('dark')
      } else {
        document.documentElement.classList.remove('dark')
      }
    }

    applyTheme()

    // Listen for OS-level theme changes (only matters if we are in 'system' mode)
    const mql = window.matchMedia('(prefers-color-scheme: dark)')
    const handleSystemChange = () => {
      if (mode === 'system') {
        applyTheme()
      }
    }

    mql.addEventListener('change', handleSystemChange)
    return () => mql.removeEventListener('change', handleSystemChange)
  }, [mode])

  /** Update theme mode and persist to storage. */
  const setThemeMode = (newMode: ThemeMode) => {
    setMode(newMode)
    void chrome.storage.local.set({ themeMode: newMode })
  }

  return { mode, setThemeMode }
}
