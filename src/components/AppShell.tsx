import { useEffect, useState, type ReactNode } from 'react'
import { NavLink } from 'react-router-dom'
import type { Store } from '../domain/types'

// The active application frame is ShopWorkspace. This shared hook keeps its
// theme preference and the document-level dark class in one place.
const THEME_STORAGE_KEY = 'daftar-al-mahall-theme-v1'

export type ThemeMode = 'light' | 'dark' | 'system'
export function useWorkspaceTheme() {
  useEffect(() => {
    try {
      document.documentElement.dataset.motion = localStorage.getItem('daftar-display-motion') === 'off' ? 'off' : 'on'
      document.documentElement.dataset.textSize = localStorage.getItem('daftar-display-textSize') === 'large' ? 'large' : 'normal'
      const saved = localStorage.getItem('daftar-palette-v1')
      document.documentElement.dataset.palette = saved && ['emerald','ocean','violet','copper'].includes(saved) ? saved : 'emerald'
    } catch { /* default palette */ }
  }, [])
  const [mode, setMode] = useState<ThemeMode>(() => {
    try {
      const saved = window.localStorage.getItem(THEME_STORAGE_KEY)
      return saved === 'dark' || saved === 'light' ? saved : 'system'
    } catch { return 'system' }
  })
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


export interface SectionLink {
  to: string
  label: string
  short: string
  icon: string
}

const colorLabels: Record<Store['activity'], string> = {
  grocery: 'بقالة',
  restaurant: 'مطعم',
  electronics: 'إلكترونيات وجوالات',
  clothing: 'ملابس وأحذية',
  perfume: 'عطور وتجميل',
  household: 'أدوات منزلية',
  wholesale: 'جملة وتجزئة',
  mixed: 'متعدد الأنشطة',
}

// Retained compatibility shell; the live route tree is framed by ShopWorkspace.
// Do not mount this alongside ShopWorkspace or the application would have two frames.
export function AppShell({
  store,
  dark,
  onToggleDark,
  sections,
  children,
}: {
  store: Store
  dark: boolean
  onToggleDark: () => void
  sections: SectionLink[]
  children: ReactNode
}) {
  const primarySections = sections.filter((section) =>
    ['/', '/sale', '/products', '/inventory', '/reports'].includes(section.to),
  )

  return (
    <div className="workspace-shell min-h-screen bg-[#f3f6f9] pb-24 text-[#0f2238] md:flex md:pb-0 dark:bg-[#081a2b] dark:text-slate-100">
      <aside className="workspace-sidebar hidden w-[256px] shrink-0 border-l border-slate-200 bg-white px-4 py-5 md:flex md:flex-col dark:border-white/[0.08] dark:bg-[#0b2034]">
        <div className="mb-6 px-2">
          <div className="flex items-center gap-3">
            <div className="grid size-11 place-items-center rounded-2xl bg-[#0f2a47] text-lg font-black text-orange-300 shadow-sm">
              د
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-black text-[#0f2a47] dark:text-orange-100">
                دفتر المحل الذكي
              </p>
              <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                {store.name}
              </p>
            </div>
          </div>
        </div>

        <p className="mb-3 px-3 text-[10px] font-black tracking-wide text-slate-400">القائمة الرئيسية</p>
        <nav className="space-y-1" aria-label="التنقل الرئيسي">
          {sections.map((section) => (
            <NavLink
              key={section.to}
              to={section.to}
              end={section.to === '/'}
              className={({ isActive }) =>
                `workspace-nav-link group flex min-h-12 items-center gap-3 rounded-2xl px-3 text-sm font-bold transition ${
                  isActive
                    ? 'bg-[#0f2a47] text-white shadow-[0_8px_18px_rgba(15,42,71,0.16)]'
                    : 'text-slate-600 hover:bg-orange-50 hover:text-[#0f2a47] dark:text-slate-300 dark:hover:bg-white/[0.06] dark:hover:text-orange-100'
                }`
              }
            >
              <span className="grid size-8 place-items-center rounded-xl bg-black/[0.04] text-sm font-black group-[.active]:bg-white/10 dark:bg-white/[0.06]" aria-hidden="true">
                {section.icon}
              </span>
              <span>{section.label}</span>
            </NavLink>
          ))}
        </nav>

        <div className="mt-auto rounded-2xl border border-orange-200 bg-orange-50/70 p-3 dark:border-orange-300/10 dark:bg-orange-300/[0.06]">
          <p className="text-xs font-bold text-orange-800 dark:text-orange-200">نوع النشاط التجاري</p>
          <p className="mt-1 text-sm font-black text-[#0f2a47] dark:text-white">
            {colorLabels[store.activity]}
          </p>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="workspace-header sticky top-0 z-40 border-b border-slate-200 bg-white/90 backdrop-blur-xl dark:border-white/[0.07] dark:bg-[#0b2034]/90">
          <div className="mx-auto flex h-16 max-w-[1180px] items-center justify-between px-4 md:h-[72px] md:px-8">
            <div className="min-w-0 md:hidden">
              <p className="truncate text-sm font-black text-[#0f2a47] dark:text-orange-100">
                {store.name}
              </p>
              <p className="mt-0.5 text-[11px] font-bold text-slate-500 dark:text-slate-400">
                دفتر المحل الذكي · مساحة العمل
              </p>
            </div>
            <div className="hidden items-center gap-3 md:flex">
              <span className="rounded-full border border-orange-200 bg-orange-50 px-3 py-1.5 text-xs font-black text-orange-900 dark:border-orange-300/15 dark:bg-orange-300/[0.08] dark:text-orange-200">
                مساحة العمل
              </span>
            </div>

            <button
              type="button"
              onClick={onToggleDark}
              className="grid size-12 place-items-center rounded-2xl border border-slate-200 bg-white text-lg text-[#0f2a47] shadow-sm transition hover:border-orange-200 hover:bg-orange-50 active:scale-95 dark:border-white/10 dark:bg-white/[0.06] dark:text-orange-100 dark:hover:bg-white/10"
              aria-label={dark ? 'تفعيل الوضع النهاري' : 'تفعيل الوضع الليلي'}
              title={dark ? 'الوضع النهاري' : 'الوضع الليلي'}
            >
              {dark ? '☀' : '◐'}
            </button>
          </div>
        </header>

        <div className="mx-auto w-full max-w-[1180px] flex-1">
          {children}
        </div>
      </div>

      <nav
        className="mobile-bottom-nav fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-50 grid h-[72px] grid-cols-5 rounded-[24px] border border-slate-200 bg-white/95 p-1.5 shadow-[0_16px_40px_rgba(15,42,71,0.18)] backdrop-blur-xl md:hidden dark:border-white/10 dark:bg-[#102a40]/95"
        aria-label="التنقل السريع"
      >
        {primarySections.map((section) => (
          <NavLink
            key={section.to}
            to={section.to}
            end={section.to === '/'}
            className={({ isActive }) =>
              `mobile-nav-link flex min-w-0 flex-col items-center justify-center gap-1 rounded-[18px] text-[10px] font-black transition ${
                isActive
                  ? 'bg-[#0f2a47] text-white'
                  : 'text-slate-500 hover:bg-orange-50 hover:text-[#0f2a47] dark:text-slate-300 dark:hover:bg-white/[0.06]'
              }`
            }
          >
            <span className="text-base leading-none" aria-hidden="true">{section.icon}</span>
            <span className="max-w-full truncate px-1">{section.short}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  )
}
