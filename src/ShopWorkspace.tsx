import { useScopedFlag } from './components/useScopedFlag'
import { StorePicker, StoreList, type BarProps } from './components/WorkspaceBar'
import { activityPresentation } from './components/activityPresentation'
import { StoreMark } from './components/StoreMark'
import { setMotionEnabled, useMotionEnabled, useSystemReducedMotion } from './components/appearance'
import { SectionFinder } from './components/SectionFinder'
import { hasPendingTrialUpgrade } from './features/auth/trialIdentityState'
import { lazy, Suspense, useEffect, useEffectEvent, useCallback, useMemo, useRef, useState } from 'react'
import { Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom'
import { ChevronDown, ChevronLeft, LockKeyhole, LogOut, Menu, Monitor, Moon, Pause, Play, Settings, ShieldCheck, Smartphone, Sun, X } from 'lucide-react'
import { db } from './data/db'
import { getActorBoundSupabaseClient, getSupabaseClient } from './supabaseClient'
import type { Store as StoreType } from './domain/types'
import { getProductSyncConflict, processStoreSync, resolveProductSyncConflict, type ProductConflictResolution } from './data/syncWorker'
import { createStoreRestoreRequestKey, downloadStoreSnapshot } from './data/storeSnapshot'
import { getSyncQueueSummary } from './data/syncOutbox'
import { hydrateEmptyStoreFromSnapshot } from './data/storeHydration'
import { useWorkspaceTheme } from './components/useWorkspaceTheme'
import { useDialogFocus } from './components/useDialogFocus'
import { isCompletedWorkspaceCache, getLocalActorScope, assertRunningWorkspaceAccess, assertWorkspaceCacheAccess, getAvailableWorkspaceStores, getOfflineOwnerStores, parseActiveWorkspaceRoles, WorkspaceAccessChangedError } from './data/workspaceStores'
import { getAppAccess, type AccessState } from './accessGuard'
import type { OfflineLease } from './data/offlineLease'
import { subscribeDatabaseLifecycleNotice, type DatabaseLifecycleNotice } from './data/databaseLifecycle'
import { isStaleDatabaseClientError } from './data/databaseCompatibility'
import { StaffInvitationsPanel, type InvitationGate } from './features/settings/StaffInvitationsPanel'
import { canOpenWorkspaceRoute } from './domain/workspacePermissions'
import { getWorkspaceNavigation, getMobilePrimary, navigationIconKinds } from './components/workspaceNavigation'
import { verifyOnlineWorkspaceDatabase } from './data/workspaceDatabaseScope'

const PharmacyScreen = lazy(() => import('./features/pharmacy/PharmacyScreen'))
const pharmacyPaths = new Set(['/','/pos','/products','/purchases','/inventory','/returns','/reports'])
const FirstRunWizard = lazy(() => import('./features/onboarding/FirstRunWizard').then((module) => ({ default: module.FirstRunWizard })))
const HomeDashboard = lazy(() => import('./features/home/HomeDashboard').then((module) => ({ default: module.HomeDashboard })))
const QuickSaleScreen = lazy(() => import('./features/sale/QuickSaleScreen').then((module) => ({ default: module.QuickSaleScreen })))
const ProductsScreen = lazy(() => import('./features/products/ProductsScreen').then((module) => ({ default: module.ProductsScreen })))
const PurchasesScreen = lazy(() => import('./features/purchases/PurchasesScreen').then((module) => ({ default: module.PurchasesScreen })))
const InventoryScreen = lazy(() => import('./features/inventory/InventoryScreen').then((module) => ({ default: module.InventoryScreen })))
const DebtScreen = lazy(() => import('./features/debt/DebtScreen').then((module) => ({ default: module.DebtScreen })))
const CashScreen = lazy(() => import('./features/cash/CashScreen').then((module) => ({ default: module.CashScreen })))
const ReturnsScreen = lazy(() => import('./features/returns/ReturnsScreen').then((module) => ({ default: module.ReturnsScreen })))
const ReportsScreen = lazy(() => import('./features/reports/ReportsScreen').then((module) => ({ default: module.ReportsScreen })))
const SettingsScreen = lazy(() => import('./features/settings/SettingsScreen').then((module) => ({ default: module.SettingsScreen })))
const EmployeesScreen = lazy(() => import('./features/employees/EmployeesScreen').then((module) => ({ default: module.EmployeesScreen })))
const RestaurantScreen = lazy(() => import('./features/restaurant/RestaurantScreen').then((module) => ({ default: module.RestaurantScreen })))

const ACTIVE_STORE_KEY = 'daftar-al-mahall-active-store-v1'
const LAYOUT_MODE_KEY = 'daftar-al-mahall-layout-mode-v1'
type WorkspaceLayoutMode = 'phone' | 'desktop'

function readLayoutMode(): WorkspaceLayoutMode {
  try {
    const saved = window.localStorage.getItem(LAYOUT_MODE_KEY)
    if (saved === 'desktop' || saved === 'phone') return saved
    return window.matchMedia('(min-width: 1024px)').matches ? 'desktop' : 'phone'
  } catch {
    return 'phone'
  }
}

function DatabaseLifecycleNoticeBanner() {
  const [notice, setNotice] = useState<DatabaseLifecycleNotice | null>(null)

  useEffect(() => subscribeDatabaseLifecycleNotice(setNotice), [])

  if (!notice) return null

  const blocked = notice.type === 'blocked'
  return (
    <div dir="rtl" role="alert" aria-live="assertive" className="mx-auto w-full max-w-[1600px] px-3 pt-3 sm:px-5 lg:px-7">
      <div className="rounded-2xl border border-notice-300 bg-notice-50 p-4 text-sm leading-7 text-notice-950 dark:border-notice-800 dark:bg-notice-950 dark:text-notice-100">
        <p className="font-extrabold">{blocked ? 'هناك تبويب آخر يمنع تحديث قاعدة البيانات' : 'تم إغلاق اتصال قاعدة البيانات القديم بأمان'}</p>
        <p className="mt-1">
          {blocked
            ? 'أغلق أو حدّث التبويبات الأخرى المفتوحة للتطبيق حتى تكتمل الترقية. سيواصل هذا التبويب الانتظار تلقائياً؛ لا تمسح بيانات المتصفح ولا تحذف التخزين.'
            : 'يحتاج التطبيق إلى إعادة تحميل بعد اكتمال الترقية. بيانات المحل لم تُحذف.'}
        </p>
        <button type="button" onClick={() => window.location.reload()} className="ui-button ui-button-primary mt-3">
          إعادة تحميل التطبيق
        </button>
      </div>
    </div>
  )
}
function LoadingWorkspace({ showDatabaseNotice = true }: { showDatabaseNotice?: boolean } = {}) {
  return (
    <>
      {showDatabaseNotice && <DatabaseLifecycleNoticeBanner />}
    <div dir="rtl" role="status" aria-live="polite" className="flex min-h-[55vh] items-center justify-center p-6">
      <div className="ui-surface w-full max-w-sm rounded-3xl p-6 text-center">
        <div aria-hidden="true" className="mx-auto mb-4 h-9 w-9 workspace-loading-spinner motion-safe:animate-spin rounded-full border-4 border-[var(--ds-line)] border-t-[var(--control-primary)]" />
        <p className="font-bold text-[var(--ds-ink)]">نجهّز مساحة المحل...</p>
        <p className="mt-1 text-sm text-[var(--ds-muted)]">لحظات ونفتح لك بيانات محلك</p>
      </div>
    </div>
    </>
  )
}

function WorkspaceError({ message, retry, signOut }: { message: string; retry: () => void; signOut?: () => void }) {
  return (
    <>
      <DatabaseLifecycleNoticeBanner />
    <div dir="rtl" className="flex min-h-screen items-center justify-center bg-[var(--ds-surface-soft)] p-6">
      <div className="ui-surface w-full max-w-md rounded-3xl p-6 text-center">
        <h1 className="text-lg font-extrabold text-[var(--danger)]">تعذّر فتح بيانات المحل</h1>
        <p className="mt-3 break-words text-sm leading-7 text-[var(--ds-muted)]" role="alert">{message}</p>
        <button type="button" onClick={retry} className="ui-button ui-button-primary mt-5">إعادة المحاولة</button>
        {signOut && <button type="button" onClick={signOut} className="ui-button ui-button-secondary mt-3 w-full">تسجيل الخروج</button>}
        <a className="mt-4 block break-words text-sm font-bold underline text-[var(--ds-ink)]" href="/recover-device">استعادة نسخة الجهاز نفسه قبل التنزيل</a>
        <a className="mt-4 block break-words text-sm font-bold underline text-[var(--ds-ink)]" href="/review-legacy">مراجعة نسخة النقل وفتح المحل السحابي</a>
      </div>
    </div>
    </>
  )
}

export default function ShopWorkspace({ offlineAccess, onOfflineLock, accountAccess, onOpenActivation, accountEmail, anonymous }: {
  accountEmail?: string
  anonymous?: boolean
  offlineAccess?: OfflineLease
  onOfflineLock?: () => void
  accountAccess?: AccessState
  onOpenActivation?: () => void
} = {}) {
  const { dark, toggleDark, mode, setMode } = useWorkspaceTheme()
  const trialExit = useRef<HTMLDialogElement>(null)
  const [leaving, setLeaving] = useState(false)
  const [store, setActiveStore] = useState<StoreType | null>(null)
  const activeStoreKey = useRef(ACTIVE_STORE_KEY)
  const [workspaceUserId, setWorkspaceUserId] = useState<string | null>(null)
  const workspaceEpoch = useRef(0)
  const workspaceLoadInFlight = useRef(false)
  const [availableStores, setAvailableStores] = useState<StoreType[]>([])
  const [loading, setLoading] = useState(true)
  const [invitationGate,setInvitationGate] = useState<InvitationGate>('checking')
  const [hasMemberships,setHasMemberships]=useState(false)
  const [error, setError] = useState('')
  const [layoutMode, setLayoutMode] = useState<WorkspaceLayoutMode>(readLayoutMode)
  const [isAdmin, setIsAdmin] = useState(false)
  const [syncNotice, setSyncNotice] = useState('')
  const [online, setOnline] = useState(() => navigator.onLine)
  useEffect(() => {
    const update = () => setOnline(navigator.onLine)
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [])
  const [productSyncConflict, setProductSyncConflict] = useState<{ id: string; name: string } | null>(null)
  function setStore(next: StoreType | null) {
    setSyncNotice('')
    setProductSyncConflict(null)
    setActiveStore(next)
  }
  const moreTriggerRef = useRef<HTMLButtonElement>(null)
  const moreDialogRef = useRef<HTMLElement>(null)
  const location = useLocation()
  const [moreOpen, setMoreOpen] = useScopedFlag(JSON.stringify([location.pathname, layoutMode]))

  const verifyRunningWorkspace = useCallback(async (target: StoreType, epoch: number) => {
    const expectedUserId = workspaceUserId
    if (!expectedUserId || workspaceEpoch.current !== epoch || !navigator.onLine) throw new WorkspaceAccessChangedError()
    try {
      const client = getSupabaseClient()
      const { data: before, error: sessionError } = await client.auth.getSession()
      if (sessionError || before.session?.user.id !== expectedUserId) throw new WorkspaceAccessChangedError()
      const { data: role, error: roleError } = await client.rpc('current_store_role', { p_store_id: target.id })
      if (roleError) throw roleError
      // current_store_role includes the account-access gate. An unlinked owner
      // needs a separate entitlement check because no membership exists yet.
      const allowed = role !== null || (target.syncStatus === 'pending_link' && (await getAppAccess(expectedUserId)).isAllowed)
      const { data: after, error: afterError } = await client.auth.getSession()
      if (afterError || workspaceEpoch.current !== epoch) throw new WorkspaceAccessChangedError()
      assertRunningWorkspaceAccess(target, expectedUserId, after.session?.user.id, role, allowed)
    } catch {
      throw new WorkspaceAccessChangedError()
    }
  }, [workspaceUserId])

  function lockWorkspace() {
    workspaceEpoch.current += 1
    setStore(null)
    setAvailableStores([])
    setIsAdmin(false)
    setError(new WorkspaceAccessChangedError().message)
  }

  async function handleSignOut(confirmed = false) {
    if (offlineAccess) { onOfflineLock?.(); return }
    if (leaving) return
    if (!confirmed && trialExit.current && workspaceUserId && (anonymous || hasPendingTrialUpgrade(workspaceUserId))) {
      trialExit.current.showModal()
      return
    }
    setLeaving(true)
    workspaceEpoch.current += 1
    try {
      const { error: signOutError } = await getSupabaseClient().auth.signOut()
      if (signOutError) throw signOutError
    } catch {
      setLeaving(false)
      setError('تعذر تأكيد تسجيل الخروج. تحقق من الاتصال وحاول مجدداً. بيانات المحل محفوظة.')
    }
  }

  async function handleResolveProductConflict(resolution: ProductConflictResolution) {
    if (offlineAccess || !store || !productSyncConflict) return
    try {
      const epoch = workspaceEpoch.current
      const verify = () => verifyRunningWorkspace(store, epoch)
      await verify()
      const scope = getLocalActorScope(store)
      if (!scope) throw new WorkspaceAccessChangedError()
      await resolveProductSyncConflict(store.id, productSyncConflict.id, resolution, verify, scope)
      const result = await processStoreSync(store.id, verify, scope)
      const [queue, conflict] = await Promise.all([getSyncQueueSummary(store.id), getProductSyncConflict(store.id)])
      const product = conflict?.payload.product as Record<string, unknown> | undefined
      setProductSyncConflict(conflict ? { id: conflict.id, name: typeof product?.name === 'string' ? product.name : 'منتج' } : null)
      setSyncNotice(result.blockedReason === 'legacy_relink_required'
          ? 'هذا المحل محفوظ محلياً بلا نقطة ربط أصلية موثقة؛ لم نرفع أو ننزّل بياناته. يلزم إجراء استعادة وربط آمن مستقل.'
          : queue.conflict ? `توجد ${queue.conflict} عملية محفوظة تحتاج مراجعة قبل إكمال المزامنة.` : '')
    } catch (caught) {
      if (caught instanceof WorkspaceAccessChangedError) { lockWorkspace(); return }
      setSyncNotice(caught instanceof Error ? caught.message : 'تعذر حل تعارض المنتج.')
      const nextConflict = await getProductSyncConflict(store.id)
      if (nextConflict) {
        const product = nextConflict.payload.product as Record<string, unknown> | undefined
        setProductSyncConflict({
          id: nextConflict.id,
          name: typeof product?.name === 'string' ? product.name : 'منتج',
        })
      } else {
        setProductSyncConflict(null)
      }
    }
  }

  async function loadStore() {
    // React StrictMode and repeated retries can invoke startup twice. Only one
    // initialization may own the local hydration transaction for this mount.
    if (workspaceLoadInFlight.current) return
    workspaceLoadInFlight.current = true
    const loadEpoch = ++workspaceEpoch.current
    try {
      if (offlineAccess) {
        if (navigator.onLine || Date.now() >= offlineAccess.expiresAt || Date.now() < offlineAccess.issuedAt) {
          throw new Error('أعد التحقق من صلاحية الحساب قبل فتح المحل.')
        }
        const { localStores, cursors } = await db.transaction('r', [db.stores, db.syncCursors], async () => ({
          localStores: await db.stores.toArray(),
          cursors: await db.syncCursors.toArray(),
        }))
        const permitted = getOfflineOwnerStores(localStores, new Set(offlineAccess.storeIds), offlineAccess.userId,
          new Set(cursors.filter(cursor => Number.isSafeInteger(cursor.revision) && cursor.revision >= 0).map(cursor => cursor.storeId)))
        if (!permitted.length) throw new Error('لا يوجد محل مرتبط ومحفوظ على هذا الجهاز ضمن التصريح. أعد الاتصال بالإنترنت.')
        setIsAdmin(false)
        setAvailableStores(permitted)
        activeStoreKey.current = `${ACTIVE_STORE_KEY}:${offlineAccess.userId}`
        const preferred = localStorage.getItem(activeStoreKey.current)
        const selected = permitted.find(item => item.id === preferred) ?? (permitted.length === 1 ? permitted[0] : null)
        setStore(selected)
        if (selected) localStorage.setItem(activeStoreKey.current, selected.id)
        return
      }
      const client = getSupabaseClient()
      const { data: userResult, error: userError } = await client.auth.getSession()
      if (userError) throw userError
      if (!userResult.session?.user) throw new Error('انتهت جلسة الدخول. سجّل الدخول مجدداً.')
      if(navigator.onLine){
        const userId=userResult.session.user.id
        const epoch=workspaceEpoch.current
        const scope=await verifyOnlineWorkspaceDatabase(userId,()=>workspaceEpoch.current===epoch)
        if(!scope.ready)return
        setHasMemberships(scope.hasMemberships)
      }
      const actorId = userResult.session.user.id
      const requestClient = navigator.onLine ? await getActorBoundSupabaseClient(actorId) : client
      const { data: adminFlag, error: adminCheckError } = await requestClient.rpc('is_current_user_app_admin')
      setIsAdmin(!adminCheckError && adminFlag === true)
      const { data: memberships, error: membershipError } = await requestClient
        .from('store_memberships')
        .select('store_id,role')
        .eq('user_id', userResult.session.user.id)
        .eq('status', 'active')
      const localStoresBeforeRestore = await db.stores.toArray()
      if (membershipError && (navigator.onLine || !localStoresBeforeRestore.some((item) => item.syncStatus === 'pending_link' && item.ownerUserId === userResult.session.user.id))) throw membershipError
      const userId = userResult.session.user.id
      setWorkspaceUserId(userId)
      const roles = parseActiveWorkspaceRoles(membershipError ? [] : memberships ?? [])
      const allowedStoreIds = new Set(roles.keys())
      const localStoreIds = new Set(localStoresBeforeRestore.map((item) => item.id))
      for (const local of getAvailableWorkspaceStores(localStoresBeforeRestore, allowedStoreIds, userId)) {
        assertWorkspaceCacheAccess(local, roles, userId)
      }

      // A member signing in on a new device has a remote membership but no local
      // Dexie store. Restore only that empty-device case; never overwrite a local store.
      for (const storeId of allowedStoreIds) {
        if (localStoreIds.has(storeId)) continue
        const snapshot = await downloadStoreSnapshot(
          requestClient,
          storeId,
          createStoreRestoreRequestKey(),
        )
        const role = roles.get(storeId)
        const { data: current, error: sessionError } = await client.auth.getSession()
        if (sessionError || current.session?.user.id !== userId || !role || workspaceEpoch.current !== loadEpoch) throw new Error('تغير حساب الدخول أثناء تنزيل المحل.')
        const { data: refreshed, error: refreshError } = await client.from('store_memberships')
          .select('store_id,role').eq('user_id', userId).eq('store_id', storeId).eq('status', 'active')
        if (refreshError || parseActiveWorkspaceRoles(refreshed ?? []).get(storeId) !== role) {
          throw new Error('تغيرت صلاحية المحل أثناء تنزيل البيانات.')
        }
        try {
          await hydrateEmptyStoreFromSnapshot(snapshot, { cacheAccess: { userId, role } })
        } catch (caught) {
          // Another tab may have committed the same scoped snapshot first.
          // Never overwrite it; adopt only a fully initialized, matching cache.
          const [existing, cursor] = await db.transaction('r', [db.stores, db.syncCursors], async () => Promise.all([db.stores.get(storeId), db.syncCursors.get(storeId)]))
          if (!existing || !cursor || !isCompletedWorkspaceCache(existing, cursor, storeId, userId, role)) throw caught
        }
      }

      const stores = getAvailableWorkspaceStores(
        await db.stores.toArray(),
        allowedStoreIds,
        userResult.session.user.id,
      )
      if (!stores.length && localStoresBeforeRestore.some(item => allowedStoreIds.has(item.id) &&
          item.syncStatus === 'pending_link' && !item.ownerUserId)) {
        throw new Error('توجد نسخة نقل محلية غير مربوطة للمحل السحابي. راجع ملف النقل واختر المتابعة من السحابة دون دمج قبل بدء العمل.')
      }
      for (const local of stores) assertWorkspaceCacheAccess(local, roles, userId)
      const { data: finalSession, error: finalError } = await client.auth.getSession()
      if (finalError || finalSession.session?.user.id !== userId || workspaceEpoch.current !== loadEpoch) throw new WorkspaceAccessChangedError()
      setAvailableStores(stores)
      activeStoreKey.current = `${ACTIVE_STORE_KEY}:${userResult.session.user.id}`
      const preferredId = localStorage.getItem(activeStoreKey.current)
      const active = stores.find((item) => item.id === preferredId) ?? (stores.length === 1 ? stores[0] : null)
      setStore(active)
      if (active) localStorage.setItem(activeStoreKey.current, active.id)
    } catch (caught) {
      if (workspaceEpoch.current !== loadEpoch) return
      setError(
        isStaleDatabaseClientError(caught)
          ? 'نسخة التطبيق المفتوحة أقدم من إصدار قاعدة البيانات المحفوظة. حدّث الصفحة وافتح أحدث نسخة من التطبيق. لا تمسح بيانات المتصفح أو التخزين؛ بيانات المحل تحتاج إلى البقاء محفوظة.'
          : caught instanceof Error ? caught.message : 'تعذّر قراءة بيانات المحل المحفوظة',
      )
    } finally {
      workspaceLoadInFlight.current = false
      if (workspaceEpoch.current === loadEpoch) setLoading(false)
    }
  }

  // This mount owns exactly one hydration. Rechecking account state must not
  // trigger a second load or recreate a store while an outbox is being read.
  const initializeWorkspace = useEffectEvent(loadStore)
  useEffect(() => {
    let active = true
    queueMicrotask(() => {
      if (active) void initializeWorkspace()
    })
    return () => { active = false }
  }, [])

  function retryLoad() {
    if (workspaceLoadInFlight.current) return
    setInvitationGate('checking')
    setLoading(true)
    setError('')
    void loadStore()
  }

  useEffect(() => {
    try {
      window.localStorage.setItem(LAYOUT_MODE_KEY, layoutMode)
    } catch {
      // The selected layout remains active for this session if storage is unavailable.
    }
  }, [layoutMode])

  useEffect(() => {
    // Clear notices when selecting the store, before the next paint.
    if (offlineAccess || !store?.id) return

    let active = true
    let running = false
    const epoch = workspaceEpoch.current
    const verify = async () => {
      if (!active) throw new WorkspaceAccessChangedError()
      // The pending link may have completed since the effect started.
      const local = await db.stores.get(store.id)
      if (!local || local.role !== store.role || !active) throw new WorkspaceAccessChangedError()
      await verifyRunningWorkspace(local, epoch)
      if (!active) throw new WorkspaceAccessChangedError()
    }
    const handleOffline = () => {
      if (active && store.role !== 'owner') lockWorkspace()
    }

    const syncSupportedEvents = async () => {
      if (!active || running || !navigator.onLine) return
      running = true
      try {
        // Push this device's durable outbox before pulling remote transactions.
        // The pull cursor advances only after each complete local transaction commits.
        await verify()
        const scope = getLocalActorScope(store)
        if (!scope) throw new WorkspaceAccessChangedError()
        const result = await processStoreSync(store.id, verify, scope)
        await verify()
        const [refreshedStore, queue, conflict] = await Promise.all([
          db.stores.get(store.id), getSyncQueueSummary(store.id), getProductSyncConflict(store.id),
        ])
        if (!active) return
        if (store.activity === 'pharmacy') {
          window.dispatchEvent(new CustomEvent('daftar:pharmacy-sync', { detail: store.id }))
        }
        if (refreshedStore && refreshedStore.syncStatus !== store.syncStatus) setActiveStore({ ...refreshedStore, role: store.role })
        setSyncNotice(result.blockedReason === 'legacy_relink_required'
          ? 'هذا المحل محفوظ محلياً بلا نقطة ربط أصلية موثقة؛ لم نرفع أو ننزّل بياناته. يلزم إجراء استعادة وربط آمن مستقل.'
          : queue.conflict ? `توجد ${queue.conflict} عملية محفوظة تحتاج مراجعة قبل إكمال المزامنة.` : '')
        const product = conflict?.payload.product as Record<string, unknown> | undefined
        setProductSyncConflict(conflict ? { id: conflict.id, name: typeof product?.name === 'string' ? product.name : 'منتج' } : null)
      } catch (caught) {
        // Keep local data and the durable outbox intact, but surface blocked sync
        // states so the owner knows the device is not yet synchronized.
        if (!active) return
        if (caught instanceof WorkspaceAccessChangedError) {
          // An owner already working locally retains the existing offline behavior;
          // staff and online denials must immediately remove the workspace.
          if (navigator.onLine || store.role !== 'owner') lockWorkspace()
          return
        }
        setSyncNotice(caught instanceof Error ? caught.message : 'تعذرت مزامنة بيانات المحل؛ ستتم إعادة المحاولة لاحقاً.')
        const conflict = await getProductSyncConflict(store.id)
        if (!active) return
        if (conflict) {
          const product = conflict.payload.product as Record<string, unknown> | undefined
          setProductSyncConflict({
            id: conflict.id,
            name: typeof product?.name === 'string' ? product.name : 'منتج',
          })
        } else {
          setProductSyncConflict(null)
        }
      } finally {
        running = false
      }
    }

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') void syncSupportedEvents()
    }

    void syncSupportedEvents()
    const intervalId = window.setInterval(() => void syncSupportedEvents(), 30_000)
    window.addEventListener('online', syncSupportedEvents)
    window.addEventListener('offline', handleOffline)
    document.addEventListener('visibilitychange', handleVisibility)

    return () => {
      active = false
      window.clearInterval(intervalId)
      window.removeEventListener('online', syncSupportedEvents)
      window.removeEventListener('offline', handleOffline)
      document.removeEventListener('visibilitychange', handleVisibility)
    }
  }, [store, verifyRunningWorkspace, offlineAccess])
  const moreVisible = moreOpen && layoutMode === 'phone'
  useDialogFocus(moreVisible && !loading && !error && store ? 'workspace-more' : null, () => moreDialogRef.current, () => setMoreOpen(false), () => moreTriggerRef.current)


  const visibleNavigationGroups = useMemo(() => getWorkspaceNavigation(store, isAdmin, Boolean(offlineAccess)), [isAdmin, store, offlineAccess])
  const visibleNavigation = useMemo(() => visibleNavigationGroups.flatMap((group) => group.items), [visibleNavigationGroups])
  const activeNavigation = useMemo(
    () => visibleNavigation.find((item) => item.to === location.pathname) ?? visibleNavigation[0],
    [location.pathname, visibleNavigation],
  )
  const mobilePrimary = getMobilePrimary(store)
  const mobileNavigation = visibleNavigation.filter(item => mobilePrimary.includes(item.to))
  const hasMoreActive = visibleNavigation.some((item) => !mobilePrimary.includes(item.to) && item.to === location.pathname)
  const headerRef = useRef<HTMLElement>(null)
  const bottomNavRef = useRef<HTMLElement>(null)
  useEffect(() => {
    const header = headerRef.current
    const shell = header?.closest<HTMLElement>(".workspace-shell")
    if (!header || !shell) return
    const bottomNav = bottomNavRef.current
    const update = () => {
      shell.style.setProperty("--workspace-header-height", `${header.offsetHeight}px`)
      shell.style.setProperty("--workspace-bottom-height", `${bottomNav?.offsetHeight ?? 0}px`)
    }
    update()
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null
    observer?.observe(header)
    if (bottomNav) observer?.observe(bottomNav)
    window.addEventListener("resize", update)
    return () => {
      observer?.disconnect()
      window.removeEventListener("resize", update)
      shell.style.removeProperty("--workspace-header-height")
      shell.style.removeProperty("--workspace-bottom-height")
    }
  }, [loading, error, store, layoutMode])

  const account = offlineAccess ? 'العمل المحلي' : anonymous ? 'حساب تجربة مؤقت' : accountEmail || 'حساب المحل'
  const exitDialog = <dialog ref={trialExit} dir="rtl" className="market-account" aria-labelledby="leave-title">
    <header><h2 id="leave-title">قبل أن تغادر التجربة</h2></header>
    <p>قد تفقد الوصول إلى محلك إن خرجت قبل تثبيت البريد وكلمة المرور. يمكنك إكمال الربط من هذا الجهاز الآن.</p>
    <button type="button" onClick={() => {
      trialExit.current?.close()
      const button = document.querySelector<HTMLButtonElement>('#trial-identity button')
      if (button?.getAttribute('aria-expanded') === 'false') button.click()
      button?.focus()
      button?.scrollIntoView({ block: 'center' })
    }}>العودة لتثبيت الحساب</button>
    <button type="button" onClick={() => trialExit.current?.close()}>إلغاء</button>
    <button type="button" className="market-exit" onClick={() => { trialExit.current?.close(); void handleSignOut(true) }}>متابعة تسجيل الخروج</button>
  </dialog>
  if (leaving) return <div className="market-loading" role="status" dir="rtl">جارٍ تسجيل الخروج…<progress aria-label="تسجيل الخروج" /></div>
  if (loading) return <LoadingWorkspace />
  if (error) return <>{exitDialog}<WorkspaceError message={error} retry={retryLoad} signOut={() => void handleSignOut()} /></>
  const context = {
    account, admin: isAdmin, offlineAccess: Boolean(offlineAccess), availableStores,
    onExit: () => void handleSignOut(),
    onChoose: (next: StoreType) => {
      setStore(next)
      localStorage.setItem(activeStoreKey.current, next.id)
    },
  }
  if (!store && availableStores.length > 0) return <>{exitDialog}<StorePicker {...context} /></>
  if (!store && offlineAccess) return <WorkspaceError message="لا يوجد محل محفوظ ضمن التصريح." retry={retryLoad} />
  if (!store) {
    return (
      <div dir="rtl" className="min-h-screen bg-ds-canvas">
        {exitDialog}
        <div className="market-intro">
          <h1 className="sr-only">لنجهّز محلك بطريقة صحيحة</h1>
          <bdi>{account}</bdi>
          {isAdmin && <NavLink to="/admin">إدارة النظام</NavLink>}
          <button type="button" onClick={() => void handleSignOut()}>تسجيل الخروج</button>
        </div>
        {workspaceUserId && <StaffInvitationsPanel userId={workspaceUserId} onGate={setInvitationGate} onChanged={()=>window.location.reload()} />}
        {invitationGate==='clear' && hasMemberships && <p role="status" className="mx-auto mt-4 max-w-xl rounded-xl border bg-white p-4 text-center text-sm">لا توجد عضوية نشطة تتيح فتح محل لهذا الحساب. راجع مالك المحل أو حدّث صلاحية العضوية. لم ننشئ محلاً جديداً ولم نحذف أي بيانات.</p>}
        {invitationGate==='clear' && !hasMemberships && <Suspense fallback={<LoadingWorkspace />}>
          <FirstRunWizard onComplete={(created) => {
            setStore(created)
            setAvailableStores([created])
            localStorage.setItem(activeStoreKey.current, created.id)
          }} />
        </Suspense>}
      </div>
    )
  }

  return (
    <div dir="rtl" data-layout-mode={layoutMode} className="workspace-shell min-h-screen bg-ds-canvas text-ds-ink dark:bg-ds-canvas dark:text-slate-100">
      <a href="#workspace-content" className="workspace-skip-link"
        onClick={event => {
          const target = document.getElementById('workspace-content')
          if (!target) return
          event.preventDefault()
          target.focus({ preventScroll: true })
          target.scrollIntoView({ block: 'start', behavior: 'instant' })
        }}>انتقل إلى محتوى الصفحة</a>
      <DatabaseLifecycleNoticeBanner />
      {exitDialog}
      <WorkspaceBar {...context} headerRef={headerRef} store={store} section={activeNavigation.label}
        layoutMode={layoutMode} setLayoutMode={setLayoutMode} dark={dark} toggleDark={toggleDark} onPlan={onOpenActivation} />

      {!online && <div role="status" className="mx-3 mt-2 rounded-xl border border-notice-300 bg-notice-50 px-3 py-2 text-sm text-notice-950 dark:border-notice-800 dark:bg-notice-950 dark:text-notice-100">{store.activity === 'restaurant' ? 'لا يوجد اتصال. حفظ طلبات المطعم يحتاج إلى الإنترنت حالياً وتأكيد الخادم؛ المحاولة غير المؤكدة لا تُرسل تلقائياً.' : 'لا يوجد اتصال. العمليات التي تدعم الحفظ المحلي ستبقى على الجهاز حتى عودة الاتصال.'}</div>}
      {(syncNotice || productSyncConflict) && (
        <div role="status" aria-live="polite" className="mx-auto mt-3 max-w-[1600px] px-3 sm:px-5 lg:px-7">
          <div className="rounded-xl border border-notice-200 bg-notice-50 px-4 py-3 text-sm font-semibold leading-6 text-notice-900 dark:border-notice-800 dark:bg-notice-950/40 dark:text-notice-100">
            {syncNotice && <p>حالة المزامنة: {syncNotice}</p>}
            {productSyncConflict && (
              <div className="mt-2 border-t border-notice-200 pt-3 dark:border-notice-800">
                <p className="font-extrabold">تعارض في المنتج: {productSyncConflict.name}</p>
                <p className="mt-1">تم تعديل بيانات هذا المنتج من جهاز آخر. اختر النسخة التي تريد الاحتفاظ بها.</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void handleResolveProductConflict('keep_remote')}
                    className="ui-button ui-button-secondary"
                  >
                    اعتماد نسخة الجهاز الآخر
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleResolveProductConflict('keep_local')}
                    className="ui-button ui-button-primary"
                  >
                    الاحتفاظ بتعديلي
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      <div className="mx-auto flex max-w-[1600px]">
        <aside className="workspace-sidebar sticky top-[var(--workspace-header-height,68px)] hidden h-[calc(100vh-var(--workspace-header-height,68px))] w-[272px] shrink-0 flex-col overflow-y-auto border-e border-slate-200 bg-white px-3 py-4 lg:flex">
          <SectionFinder key={store.id} store={store} groups={visibleNavigationGroups} />
          <nav aria-label="القائمة الرئيسية" className="space-y-6">
            {visibleNavigationGroups.map((group) => (
              <div key={group.title}>
                <p className="mb-2.5 px-3 text-[10px] font-black tracking-[.08em] text-slate-400">{group.title}</p>
                <div className="space-y-1">
                  {group.items.map((item) => {
                    const Icon = item.icon
                    return (
                      <NavLink key={item.to} to={item.to} end={item.to === '/'} className={({ isActive }) => `flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-bold transition ${isActive ? 'workspace-nav-link bg-ds-brand-deep text-white shadow-sm' : 'workspace-nav-link text-slate-600 hover:bg-slate-100 hover:text-ds-ink'}`}>
                        <span className="ui-depth-icon ui-depth-icon--nav" data-kind={navigationIconKinds[item.to] ?? "brand"} aria-hidden="true"><Icon /></span>
                        <span className="min-w-0 break-words">{item.label}</span>
                        {'primary' in item && item.primary && <span className="ms-auto shrink-0 rounded-full bg-ds-action px-2 py-0.5 text-[10px] font-extrabold text-ds-on-action">ابدأ</span>}
                      </NavLink>
                    )
                  })}
                </div>
              </div>
            ))}
          </nav>
          <div className="mt-auto rounded-2xl border border-slate-200/80 bg-gradient-to-br from-white to-slate-50 p-3.5 shadow-[0_4px_16px_rgba(16,36,58,.035)]">
            <p className="text-xs font-bold text-[var(--ds-ink)]">العملة المعتمدة</p>
            <p className="mt-1 text-xs text-[var(--ds-muted)]">الريال اليمني · ر.ي</p>
          </div>
        </aside>

        <main id="workspace-content" tabIndex={-1} className="min-w-0 flex-1 pb-24 lg:pb-8">
          <Suspense fallback={<LoadingWorkspace showDatabaseNotice={false} />}>
            {!canOpenWorkspaceRoute(store.role,location.pathname) ? <Navigate to={store.role==='cashier'&&store.activity!=='restaurant'?'/pos':'/'} replace /> :
              store.activity === 'pharmacy' && pharmacyPaths.has(location.pathname) && !(store.role === 'cashier' && location.pathname === '/') ?
                <PharmacyScreen key={store.id + ':' + store.role} store={store} offline={Boolean(offlineAccess)} /> :
              <Routes key={store.id + ':' + store.role}>
              <Route path="/" element={store.role === 'cashier' ? <Navigate to="/pos" replace /> : <HomeDashboard key={store.id} store={store} offline={Boolean(offlineAccess)} />} />
              <Route path="/pos" element={store.activity === 'restaurant' ? <RestaurantScreen key={store.id} store={store} /> : <QuickSaleScreen store={store} />} />
              <Route path="/restaurant" element={<Navigate to="/pos" replace />} />
              <Route path="/products" element={<ProductsScreen store={store} />} />
              <Route path="/purchases" element={<PurchasesScreen store={store} />} />
              <Route path="/inventory" element={<InventoryScreen store={store} />} />
              <Route path="/debts" element={<DebtScreen store={store} />} />
              <Route path="/cash" element={<CashScreen store={store} />} />
              <Route path="/returns" element={<ReturnsScreen store={store} />} />
              <Route path="/reports" element={<ReportsScreen store={store} />} />
              <Route path="/employees" element={offlineAccess ? <Navigate to="/" replace /> : <EmployeesScreen store={store} />} />
              <Route path="/staff-invitations" element={offlineAccess || !workspaceUserId ? <Navigate to="/" replace /> : <StaffInvitationsPanel userId={workspaceUserId} onChanged={()=>window.location.reload()} />} />
              <Route path="/settings" element={offlineAccess ? <Navigate to="/" replace /> : <SettingsScreen store={store} accountAccess={accountAccess} onOpenActivation={onOpenActivation} authorizedStores={availableStores} themeMode={mode} onThemeChange={setMode} layoutMode={layoutMode} onLayoutModeChange={setLayoutMode} onSignOut={()=>void handleSignOut()} onMembershipChanged={()=>window.location.reload()} onStoreChange={(next) => {
                const authorized = availableStores.find(item => item.id === next.id)
                if (!authorized) return
                setStore(authorized)
                localStorage.setItem(activeStoreKey.current, next.id)
              }} />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>}
          </Suspense>
        </main>
      </div>

      <nav ref={bottomNavRef} aria-label="التنقل السريع" className="mobile-bottom-nav fixed inset-x-0 bottom-0 z-40 border-t border-slate-200/90 bg-white/95 px-2 pb-[max(env(safe-area-inset-bottom),8px)] pt-2 backdrop-blur lg:hidden">
        <div className="mx-auto grid max-w-xl gap-1" style={{ gridTemplateColumns: `repeat(${mobileNavigation.length + 1}, minmax(0, 1fr))` }}>
          {mobileNavigation.map((item) => {
            const Icon = item.icon
            return (
              <NavLink key={item.to} to={item.to} end={item.to === '/'} className={({ isActive }) => `flex min-w-0 min-h-14 flex-col items-center justify-center gap-1 rounded-xl px-1 text-center text-[10px] font-extrabold transition ${isActive ? 'mobile-nav-link bg-ds-brand-deep text-white' : 'mobile-nav-link text-slate-500 hover:bg-slate-50'}`}>
                <span className="ui-depth-icon ui-depth-icon--nav" data-kind={navigationIconKinds[item.to] ?? "brand"} aria-hidden="true"><Icon /></span>
                <span className="min-w-0 break-words">{item.mobile}</span>
              </NavLink>
            )
          })}
          <button ref={moreTriggerRef} type="button" onClick={() => setMoreOpen(!moreOpen)} aria-haspopup="dialog" aria-expanded={moreVisible} data-section-active={hasMoreActive} aria-controls={moreVisible ? "mobile-more-menu" : undefined} className={`flex min-w-0 min-h-14 flex-col items-center justify-center gap-1 rounded-xl px-1 text-center text-[10px] font-extrabold transition ${moreVisible || hasMoreActive ? 'bg-ds-brand-deep text-white' : 'text-slate-500 hover:bg-slate-50'}`}>
            <span className="ui-depth-icon ui-depth-icon--nav" data-kind="brand" aria-hidden="true">{moreVisible ? <X /> : <Menu />}</span>
            المزيد
          </button>
        </div>
      </nav>

      {moreVisible && (
        <div className="workspace-more-overlay fixed inset-0 z-50 bg-slate-950/35 lg:hidden" onClick={() => setMoreOpen(false)}>
          <section ref={moreDialogRef} tabIndex={-1} id="mobile-more-menu" role="dialog" aria-modal="true" aria-labelledby="mobile-more-title" className="mobile-menu-sheet absolute inset-x-3 bottom-[calc(var(--workspace-bottom-height,5.5rem)+0.75rem)] max-h-[72vh] supports-[height:100dvh]:max-h-[72dvh] overflow-y-auto rounded-[24px] border border-slate-200 bg-white p-4 shadow-[0_18px_55px_rgba(15,34,56,0.18)]" onClick={(event) => event.stopPropagation()}>
            <div className="mb-3 flex items-center justify-between gap-3">
              <div>
                <h2 id="mobile-more-title" className="break-words font-black text-[var(--ds-ink)]">كل أقسام المحل</h2>
                <p className="mt-1 text-xs text-[var(--ds-muted)]">{store.name} · {activeNavigation.label}</p>
              </div>
              <button type="button" onClick={() => setMoreOpen(false)} aria-label="إغلاق قائمة الأقسام" className="ui-button ui-button-secondary w-12 shrink-0 !px-0"><X size={18} aria-hidden="true" /></button>
            </div>
            <SectionFinder store={store} groups={visibleNavigationGroups} onSelect={() => setMoreOpen(false)} />
            <div className="space-y-5 market-section-links">
              {visibleNavigationGroups.map((group) => {
                const items = group.items.filter((item) => !mobilePrimary.includes(item.to))
                if (!items.length) return null
                return (
                  <section key={group.title} aria-label={group.title}>
                    <h3 className="mb-2 px-1 text-xs font-black text-slate-500">{group.title}</h3>
                    <div className="grid grid-cols-2 gap-2">
                      {items.map((item) => {
                        const Icon = item.icon
                        return (
                          <NavLink
                            key={item.to}
                            to={item.to}
                            onClick={() => setMoreOpen(false)}
                            end={item.to === '/'}
                            className={({ isActive }) => `flex min-w-0 min-h-14 items-center gap-2 rounded-xl border px-3 text-sm font-bold transition ${isActive ? 'border-ds-brand-deep bg-ds-brand-deep text-white shadow-sm' : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'}`}
                          >
                            <span className="ui-depth-icon ui-depth-icon--nav" data-kind={navigationIconKinds[item.to] ?? "brand"} aria-hidden="true"><Icon /></span><span className="min-w-0 break-words">{item.mobile}</span><ChevronLeft size={15} className="ms-auto shrink-0 opacity-50" aria-hidden="true" />
                          </NavLink>
                        )
                      })}
                    </div>
                  </section>
                )
              })}
            </div>
          </section>
        </div>
      )}
    </div>
  )
}

export function WorkspaceBar({ headerRef, store, account, admin, offlineAccess, availableStores,
  section, layoutMode, setLayoutMode, dark, toggleDark, onChoose, onExit, onPlan }: BarProps) {
  const roleNames = { owner: 'المالك', manager: 'المدير', cashier: 'الكاشير' }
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
