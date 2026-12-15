import './workspaceBar.css'
import { useRef, type Ref } from 'react'
import { NavLink } from 'react-router-dom'
import { ChevronDown, ChevronLeft, LockKeyhole, LogOut, Monitor, Moon, Pause, Play, Settings, ShieldCheck, Smartphone, Store as Shop, Sun, X } from 'lucide-react'
import type { Store } from '../domain/types'
import { canOpenWorkspaceRoute } from '../domain/workspacePermissions'
import { activityPresentation } from './activityPresentation'
import { setMotionEnabled, useMotionEnabled, useSystemReducedMotion } from './appearance'
import { StoreMark } from './StoreMark'

const roleNames = { owner: 'المالك', manager: 'المدير', cashier: 'الكاشير' }
type Layout = 'phone' | 'desktop'
type Context = {
  availableStores: Store[]
  onChoose: (store: Store) => void
  account: string
  offlineAccess: boolean
  onExit: () => void
  admin: boolean
}

function StoreList({ availableStores, onChoose, current }: Pick<Context, 'availableStores' | 'onChoose'> & { current?: string }) {
  return <div className="market-stores">
    {availableStores.map(item => (
      <button key={item.id} type="button" aria-current={current === item.id} onClick={() => onChoose(item)}>
        <Shop size={20} />
        <span><bdi>{item.name}</bdi><small>{roleNames[item.role]} · {activityPresentation[item.activity].label}
          {item.syncStatus === 'pending_link' && ' · بانتظار الربط'}
        </small></span>
        {current === item.id ? <small>الحالي</small> : <ChevronLeft size={18} />}
      </button>
    ))}
  </div>
}

export function StorePicker({ availableStores, account, offlineAccess, onChoose, onExit, admin }: Context) {
  return <main className="market-picker" dir="rtl">
    <header><img src="/market-at-dawn.svg" width="196" height="148" alt="" />
      <h1>اختر المحل الذي تريد فتحه</h1>
      <bdi>{account}</bdi>
    </header>
    <StoreList availableStores={availableStores} onChoose={onChoose} />
    {admin && !offlineAccess && <NavLink to="/admin" className="market-admin"><ShieldCheck /> إدارة النظام</NavLink>}
    <button type="button" onClick={onExit} className="ui-button ui-button-secondary">
      {offlineAccess ? 'قفل العمل المحلي' : 'تسجيل الخروج'}
    </button>
  </main>
}

interface BarProps extends Context {
  headerRef?: Ref<HTMLElement>
  store: Store
  section: string
  layoutMode: Layout
  setLayoutMode: (value: Layout) => void
  dark: boolean
  toggleDark: () => void
  onPlan?: () => void
}

export function WorkspaceBar({ headerRef, store, account, admin, offlineAccess, availableStores,
  section, layoutMode, setLayoutMode, dark, toggleDark, onChoose, onExit, onPlan }: BarProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const settings = !offlineAccess && canOpenWorkspaceRoute(store.role, '/settings')
  const motionEnabled = useMotionEnabled()
  const systemReducedMotion = useSystemReducedMotion()
  const effectiveMotion = motionEnabled && !systemReducedMotion
  const close = () => dialog.current?.close()
  return <>
      <header ref={headerRef} className="workspace-header sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur dark:border-slate-700 dark:bg-ds-surface/95">
        <div className="workspace-header-row mx-auto flex min-h-[68px] max-w-[1600px] items-center justify-between gap-3 px-3 sm:px-5 lg:px-7">
          <div className="workspace-context flex min-w-0 items-center gap-3">
            <NavLink to={store.role === 'cashier' ? '/pos' : '/'} aria-label={store.role === 'cashier' ? 'العودة إلى البيع والطلبات' : 'العودة إلى الرئيسية'} className="store-mark">
              <StoreMark />
            </NavLink>
            <button type="button" className="market-context" aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>
              <span className="truncate">{store.name}</span>
              <small className="truncate">{section} · {roleNames[store.role]}</small>
              <ChevronDown size={17} aria-hidden="true" />
              <span className="sr-only">المحل والحساب</span>
            </button>
          </div>
          <div className="market-context-detail">
            {store.syncStatus === 'pending_link' ? 'محلي · بانتظار الربط' : activityPresentation[store.activity].label}
          </div>
          <div className="workspace-header-actions flex min-w-0 shrink-0 items-center gap-1 sm:gap-2">
            <div role="group" aria-label="هيئة العرض" className="workspace-layout-switch inline-flex shrink-0 gap-1 rounded-xl border border-slate-200 bg-slate-50 p-1 dark:border-slate-700 dark:bg-slate-900">
              {(['phone','desktop'] as const).map(value => <button key={value} type="button" aria-pressed={layoutMode === value} aria-label={value === 'phone' ? 'هيئة الهاتف' : 'هيئة الكمبيوتر'} title={value === 'phone' ? 'هيئة الهاتف' : 'هيئة الكمبيوتر'} onClick={() => setLayoutMode(value)} className="workspace-layout-option flex min-h-10 min-w-10 items-center justify-center gap-1 rounded-lg px-2 text-xs font-bold">
                {value === 'phone' ? <Smartphone size={17} aria-hidden="true" /> : <Monitor size={17} aria-hidden="true" />}<span className="hidden xl:inline">{value === 'phone' ? 'هاتف' : 'كمبيوتر'}</span>
              </button>)}
            </div>
            {availableStores.length > 1 && (
              <select aria-label="تبديل المحل" value={store.id} onChange={(event) => {
                const selected = availableStores.find(item => item.id === event.target.value)
                if (selected) onChoose(selected)
              }} className="ui-field workspace-store-select text-xs font-bold">
                {availableStores.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.syncStatus === 'pending_link' ? `${item.name} · محلي (بانتظار الربط)` : `${item.name} · سحابي`}
                  </option>
                ))}
              </select>
            )}
            <button type="button" className="motion-preference ui-button ui-button-secondary w-12 shrink-0 !px-0"
              aria-label="تقليل الحركة" aria-pressed={!effectiveMotion} disabled={systemReducedMotion}
              title={systemReducedMotion ? 'تقليل الحركة مفعّل من إعدادات الجهاز' : motionEnabled ? 'تقليل الحركة' : 'تشغيل الحركة'}
              onClick={() => setMotionEnabled(!motionEnabled)}>
              {effectiveMotion ? <Pause size={18} aria-hidden="true" /> : <Play size={18} aria-hidden="true" />}
            </button>
            <button type="button" onClick={toggleDark} aria-label={dark ? "تفعيل الوضع النهاري" : "تفعيل الوضع الليلي"} aria-pressed={dark} title={dark ? "الوضع النهاري" : "الوضع الليلي"} className="ui-button ui-button-secondary w-12 shrink-0 !px-0">{dark ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}</button>
            {settings && <NavLink to="/settings" aria-label="إعدادات المحل" className="ui-button ui-button-secondary !px-3 text-xs">
              <Settings size={16} aria-hidden="true" /><span className="hidden sm:inline">الإعدادات</span>
            </NavLink>}
            <button type="button" onClick={onExit} title={offlineAccess ? "قفل العمل المحلي" : "تسجيل الخروج"} aria-label={offlineAccess ? 'قفل العمل المحلي' : 'تسجيل الخروج'} className="ui-button ui-button-secondary !px-3 text-xs">
              {offlineAccess ? <LockKeyhole size={18} /> : <LogOut size={18} />}<span className="hidden sm:inline">{offlineAccess ? 'قفل' : 'خروج'}</span>
            </button>
            {layoutMode === 'desktop' && (
              <button type="button" onClick={() => setLayoutMode('phone')} aria-label="العودة السريعة إلى وضع الهاتف" className="workspace-mode-return fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-3 z-[60] hidden min-h-12 items-center gap-2 rounded-full border border-ds-action/20 bg-white px-4 text-sm font-extrabold text-ds-action shadow-[0_8px_24px_rgba(16,36,58,.18)]">
                <Smartphone size={18} aria-hidden="true" /> وضع الهاتف
              </button>
            )}
          </div>
        </div>
      </header>
    <dialog ref={dialog} className="market-account" aria-labelledby="market-account-title" dir="rtl">
      <header>
        <button type="button" onClick={close} aria-label="إغلاق معلومات الحساب"><X size={20} /></button>
        <h2 id="market-account-title">المحل والحساب</h2>
        <bdi>{account}</bdi>
      </header>
      <StoreList availableStores={availableStores} current={store.id} onChoose={item => { close(); if (item.id !== store.id) onChoose(item) }} />
      {settings && <NavLink to="/settings" onClick={close}><Settings size={19} />إعدادات المحل والحساب</NavLink>}
      {admin && !offlineAccess && <NavLink to="/admin" onClick={close}><ShieldCheck size={19} />إدارة النظام</NavLink>}
      {onPlan && !offlineAccess && <button type="button" onClick={() => { close(); onPlan() }}>تفعيل الاشتراك أو تمديده</button>}
      <p>{offlineAccess ? 'بعد القفل تحتاج إلى تصريح صالح للعودة.' : 'للدخول بحساب آخر، سجّل الخروج أولاً ثم اختر الحساب عند الدخول.'}</p>
      <button type="button" className="market-exit" onClick={() => { close(); onExit() }}>
        {offlineAccess ? <><LockKeyhole size={18} /> قفل العمل المحلي</> : <><LogOut size={18} /> تسجيل الخروج</>}
      </button>
    </dialog>
  </>
}
