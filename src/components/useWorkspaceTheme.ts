import { useEffect, useState } from 'react'
import { preferredTheme, THEME_STORAGE_KEY, type ThemeMode } from './appearance'

export function useWorkspaceTheme() {
  const [mode, setMode] = useState<ThemeMode>(preferredTheme)
  const [systemDark, setSystemDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches)
  const dark = mode === 'system' ? systemDark : mode === 'dark'
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const update = () => setSystemDark(media.matches)
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark)
    try { window.localStorage.setItem(THEME_STORAGE_KEY, mode) } catch { /* session only */ }
  }, [dark, mode])
  return { dark, mode, setMode, toggleDark: () => setMode(dark ? 'light' : 'dark') }
}
