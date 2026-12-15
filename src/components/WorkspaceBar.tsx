import './workspaceBar.css'
import type { Ref } from 'react'
import { NavLink } from 'react-router-dom'
import { ChevronLeft, ShieldCheck, Store as Shop } from 'lucide-react'
import type { Store } from '../domain/types'
import { activityPresentation } from './activityPresentation'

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

export function StoreList({ availableStores, onChoose, current }: Pick<Context, 'availableStores' | 'onChoose'> & { current?: string }) {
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

export interface BarProps extends Context {
  headerRef?: Ref<HTMLElement>
  store: Store
  section: string
  layoutMode: Layout
  setLayoutMode: (value: Layout) => void
  dark: boolean
  toggleDark: () => void
  onPlan?: () => void
}
