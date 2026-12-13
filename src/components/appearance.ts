export const THEME_STORAGE_KEY = 'daftar-al-mahall-theme-v1'
export type ThemeMode = 'light' | 'dark' | 'system'

export function preferredTheme(): ThemeMode {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY)
    return saved === 'dark' || saved === 'light' ? saved : 'system'
  } catch { return 'system' }
}

// Apply visual preferences before the first React render, including sign-in.
export function restoreAppearance() {
  const root = document.documentElement
  const mode = preferredTheme()
  root.classList.toggle('dark', mode === 'dark' || (mode === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches))
  try {
    root.dataset.motion = localStorage.getItem('daftar-display-motion') === 'off' ? 'off' : 'on'
    root.dataset.textSize = localStorage.getItem('daftar-display-textSize') === 'large' ? 'large' : 'normal'
    const saved = localStorage.getItem('daftar-palette-v1')
    root.dataset.palette = saved && ['emerald','ocean','violet','sapphire'].includes(saved) ? saved : 'emerald'
  } catch { /* CSS defaults when device storage is unavailable. */ }
}
