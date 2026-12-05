import type { ReactNode } from 'react'
import { NavLink } from 'react-router-dom'
import type { Store } from '../domain/types'

export interface SectionLink {
  to: string
  label: string
  short: string
  icon: string
}

const colorLabels: Record<Store['activity'], string> = {
  grocery: 'بقالة',
  electronics: 'إلكترونيات وجوالات',
  clothing: 'ملابس وأحذية',
  perfume: 'عطور وتجميل',
  household: 'أدوات منزلية',
  wholesale: 'جملة وتجزئة',
  mixed: 'متعدد الأنشطة',
}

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
    <div className="min-h-screen bg-[#f4f0e6] pb-24 text-slate-800 md:flex md:pb-0 dark:bg-[#071711] dark:text-slate-100">
      <aside className="hidden w-[248px] shrink-0 border-l border-emerald-950/[0.07] bg-[#fbfaf6]/95 px-4 py-5 md:flex md:flex-col dark:border-white/[0.07] dark:bg-[#0b2118]">
        <div className="mb-5 px-2">
          <div className="flex items-center gap-3">
            <div className="grid size-11 place-items-center rounded-2xl bg-emerald-900 text-lg font-black text-amber-200 shadow-sm">
              د
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-black text-emerald-950 dark:text-amber-50">
                دفتر المحل الذكي
              </p>
              <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                {store.name}
              </p>
            </div>
          </div>
        </div>

        <nav className="space-y-1" aria-label="التنقل الرئيسي">
          {sections.map((section) => (
            <NavLink
              key={section.to}
              to={section.to}
              end={section.to === '/'}
              className={({ isActive }) =>
                `group flex min-h-12 items-center gap-3 rounded-2xl px-3 text-sm font-bold transition ${
                  isActive
                    ? 'bg-emerald-900 text-white shadow-[0_8px_18px_rgba(6,78,59,0.13)]'
                    : 'text-slate-600 hover:bg-emerald-950/[0.05] hover:text-emerald-950 dark:text-slate-300 dark:hover:bg-white/[0.06] dark:hover:text-white'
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

        <div className="mt-auto rounded-2xl border border-amber-600/15 bg-amber-50/80 p-3 dark:border-amber-300/10 dark:bg-amber-300/[0.05]">
          <p className="text-xs font-bold text-amber-800 dark:text-amber-200">نشاط المحل</p>
          <p className="mt-1 text-sm font-black text-emerald-950 dark:text-white">
            {colorLabels[store.activity]}
          </p>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-40 border-b border-emerald-950/[0.06] bg-[#f4f0e6]/90 backdrop-blur-xl dark:border-white/[0.07] dark:bg-[#071711]/90">
          <div className="mx-auto flex h-16 max-w-[1180px] items-center justify-between px-4 md:h-[72px] md:px-8">
            <div className="min-w-0 md:hidden">
              <p className="truncate text-sm font-black text-emerald-950 dark:text-amber-50">
                {store.name}
              </p>
              <p className="mt-0.5 text-[11px] font-bold text-amber-700 dark:text-amber-300">
                بيانات تجريبية
              </p>
            </div>
            <div className="hidden items-center gap-3 md:flex">
              <span className="rounded-full border border-amber-600/20 bg-amber-100/80 px-3 py-1.5 text-xs font-black text-amber-900 dark:border-amber-300/15 dark:bg-amber-300/[0.08] dark:text-amber-200">
                بيانات تجريبية
              </span>
            </div>

            <button
              type="button"
              onClick={onToggleDark}
              className="grid size-12 place-items-center rounded-2xl border border-emerald-950/[0.08] bg-white/80 text-lg text-emerald-950 shadow-sm transition active:scale-95 dark:border-white/10 dark:bg-white/[0.06] dark:text-amber-100"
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
        className="fixed inset-x-3 bottom-3 z-50 grid h-[68px] grid-cols-5 rounded-[24px] border border-emerald-950/10 bg-[#fffdf8]/95 p-1.5 shadow-[0_14px_36px_rgba(6,78,59,0.20)] backdrop-blur-xl md:hidden dark:border-white/10 dark:bg-[#102a20]/95"
        aria-label="التنقل السريع"
      >
        {primarySections.map((section) => (
          <NavLink
            key={section.to}
            to={section.to}
            end={section.to === '/'}
            className={({ isActive }) =>
              `flex min-w-0 flex-col items-center justify-center gap-1 rounded-[18px] text-[10px] font-black transition ${
                isActive
                  ? 'bg-emerald-900 text-white'
                  : 'text-slate-500 dark:text-slate-300'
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
