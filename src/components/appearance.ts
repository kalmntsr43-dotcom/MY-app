import { useSyncExternalStore } from 'react'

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

// The toolbar and settings share a device-level preference, including in offline mode.
const appearanceChange = 'daftar:motion'
function subscribeMotion(listener: () => void) {
  window.addEventListener(appearanceChange, listener)
  return () => window.removeEventListener(appearanceChange, listener)
}

export function useMotionEnabled() {
  return useSyncExternalStore(subscribeMotion, () => document.documentElement.dataset.motion !== 'off', () => false)
}

export function setMotionEnabled(enabled: boolean) {
  const value = enabled ? 'on' : 'off'
  document.documentElement.dataset.motion = value
  try { localStorage.setItem('daftar-display-motion', value) } catch { /* session only */ }
  window.dispatchEvent(new Event(appearanceChange))
}

const reducedMotionQuery = '(prefers-reduced-motion: reduce)'

function subscribeReducedMotion(listener: () => void) {
  const media = window.matchMedia(reducedMotionQuery)
  media.addEventListener('change', listener)
  return () => media.removeEventListener('change', listener)
}

// The system accessibility setting takes precedence over decorative animation.
// Keep the stored app preference separate so changing the OS never overwrites it.
export function useSystemReducedMotion() {
  return useSyncExternalStore(subscribeReducedMotion, () => window.matchMedia(reducedMotionQuery).matches, () => true)
}
