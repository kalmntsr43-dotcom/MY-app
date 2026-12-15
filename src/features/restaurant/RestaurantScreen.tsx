import { SectionJump } from '../../components/SectionJump'
import { PagedItems } from '../../components/PagedItems'
import { useSaleLayout, useTableShortcutCount } from '../../components/saleLayoutPreference'
import { decodeRestaurantDraft, readRestaurantAttempt, prepareRestaurantAttempt, readSettlementAttempt, prepareSettlementAttempt, withRestaurantAttemptLock, repriceRestaurantLines, restaurantFailureMessage, type RestaurantAttempt, type SettlementAttempt } from './restaurantSubmission'
import { getLocalActorScope } from '../../data/workspaceStores'
import { formatPortionCount } from './restaurantPresentation'
import { DepthIcon } from '../../components/ui'
import { useSearchParams } from 'react-router-dom'
import { useDialogFocus } from '../../components/useDialogFocus'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChefHat, ClipboardList, Menu, PackagePlus, Plus, Save, ShoppingBag, Trash2 } from 'lucide-react'
import { formatMoney } from '../../domain/money'
import { adenDateKey } from '../../domain/ledger'
import {
  calculateRestaurantLineTotal,
  calculateOrderTotal,
  parseRestaurantPrice,
  emptyRestaurantWorkspace,
  hasLegacyRestaurantWorkspace,
  updateRestaurantOrderStatus,
  validateRestaurantMenuItem,
  type RestaurantAddon,
  type RestaurantMenuItem,
  type RestaurantOrder,
  type RestaurantOrderLine,
  type RestaurantWorkspaceData,
} from '../../domain/restaurantOrders'
import type { Store } from '../../domain/types'
import { scopedWorkspaceStorageKey } from '../../data/workspaceDatabaseScope'
import { RestaurantPriceConflictError, cancelRestaurantOrderCloud, createRestaurantOrderCloud, loadRestaurantCustomers, loadRestaurantWorkspace, saveRestaurantMenuItemCloud, settleRestaurantOrderCloud, setRestaurantOrderStatusCloud, type RestaurantCustomer } from '../../data/restaurantCloud'
import { buildReceiptPrintCss, getPrintPreferences, receiptFooter, defaultReceiptFooter, receiptContactLines, receiptLogo } from '../../domain/printPreferences'

interface Props { store: Store }
type Tab = 'orders' | 'menu' | 'kitchen'
type DraftOption = { id: string; label: string; price: string }

const uid = () => crypto.randomUUID()
const money = (amount: number) => formatMoney(amount)
const statusLabel = {
  new: 'جديد',
  preparing: 'قيد التجهيز',
  ready: 'جاهز',
  delivered: 'تم التسليم',
  cancelled: 'ملغي',
} as const

const inputClass = 'ui-field text-base font-semibold'
const buttonClass = 'ui-button text-sm'

function newOption(): DraftOption { return { id: uid(), label: '', price: '' } }

export function RestaurantScreen(props: Props) {
  return <ScopedRestaurantScreen key={JSON.stringify([props.store.id, props.store.role])} {...props} />
}

function ScopedRestaurantScreen({ store }: Props) {
  const saleLayout = useSaleLayout(store.id)
  const tableShortcutCount = useTableShortcutCount(store.id)
  const attemptStorageKey = scopedWorkspaceStorageKey('daftar-restaurant-pending-v1:',store.id)
  const menuStorageKey = scopedWorkspaceStorageKey('daftar-restaurant-menu-v1:',store.id)
  const actor = getLocalActorScope(store)
  const settlementStorageKey = scopedWorkspaceStorageKey('daftar-restaurant-settlement-v1:',store.id)
  const [attemptState,setAttemptState] = useState<{attempt:RestaurantAttempt|null;error:string}>(() => {
    try { return {attempt:readRestaurantAttempt(localStorage.getItem(attemptStorageKey),actor),error:''} }
    catch { return {attempt:null,error:'تعذر قراءة الطلب المعلق أو التحقق من هويته. لم تُحذف البيانات.'} }
  })
  const pendingOrderAttempt = attemptState.attempt
  const [initialDraft] = useState(() => {
    if (!pendingOrderAttempt) return { draft: null, error: '' }
    try { return { draft: decodeRestaurantDraft(pendingOrderAttempt), error: '' } }
    catch { return { draft: null, error: 'تعذر استعادة تفاصيل الطلب المعلق.' } }
  })
  const [workspace, setWorkspace] = useState<RestaurantWorkspaceData>(() => emptyRestaurantWorkspace())
  const [customers, setCustomers] = useState<RestaurantCustomer[]>([])
  const [settlementOrder, setSettlementOrder] = useState<RestaurantOrder | null>(null)
  const [settlementCashPaid, setSettlementCashPaid] = useState('')
  const [settlementCustomerId, setSettlementCustomerId] = useState('')
  const [loading, setLoading] = useState(true)
  const [kitchenRefreshFailed, setKitchenRefreshFailed] = useState(false)
  const [hasLegacyLocalData] = useState(() => hasLegacyRestaurantWorkspace(store.id))
  const [tabParams, setTabParams] = useSearchParams()
  const canManageMenu = store.role === 'owner' || store.role === 'manager'
  const requestedTab = tabParams.get('view')
  const tab: Tab = requestedTab === 'kitchen' ? 'kitchen' : requestedTab === 'menu' && canManageMenu ? 'menu' : 'orders'
  function setTab(nextTab: Tab) {
    if (nextTab === 'menu' && !canManageMenu) return
    const next = new URLSearchParams(tabParams)
    if (nextTab === 'orders') next.delete('view')
    else next.set('view', nextTab)
    setTabParams(next, { replace: true })
  }
  const [orderFilter, setOrderFilter] = useState<'all' | 'active' | keyof typeof statusLabel>('active')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [itemName, setItemName] = useState('')
  const [category, setCategory] = useState('')
  const [posCategory, setPosCategory] = useState<string | null>(null)
  const [posSearch, setPosSearch] = useState('')
  const [portions, setPortions] = useState<DraftOption[]>(() => [newOption()])
  const [addons, setAddons] = useState<DraftOption[]>([])
  const [menuError, setMenuError] = useState('')
  const [notice, setNotice] = useState(() => initialDraft.draft ? 'تم استعادة تفاصيل محاولة غير مؤكدة. أعد إرسالها بنفس المفتاح عند الاتصال؛ الخادم هو المرجع للأسعار وحالة الطلب.' : '')
  const [customerLabel, setCustomerLabel] = useState(() => initialDraft.draft?.customerLabel ?? '')
  const [tableLabel, setTableLabel] = useState(() => initialDraft.draft?.tableLabel ?? '')
  const [orderNote, setOrderNote] = useState(() => initialDraft.draft?.note ?? '')
  const [cart, setCart] = useState<RestaurantOrderLine[]>(() => initialDraft.draft?.lines ?? [])
  const [addonSelection, setAddonSelection] = useState<{ item: RestaurantMenuItem; portion: RestaurantMenuItem['portions'][number]; selectedIds: string[] } | null>(null)
  const [printOrder, setPrintOrder] = useState<RestaurantOrder | null>(null)
  const [printKind, setPrintKind] = useState<'receipt' | 'invoice' | 'kitchen'>('receipt')
  const [orderError, setOrderError] = useState(initialDraft.error)
  const [busy, setBusy] = useState(false)
  const [online, setOnline] = useState(() => navigator.onLine)
  useEffect(() => {
    const updateConnection = () => setOnline(navigator.onLine)
    window.addEventListener('online', updateConnection)
    window.addEventListener('offline', updateConnection)
    return () => { window.removeEventListener('online', updateConnection); window.removeEventListener('offline', updateConnection) }
  }, [])
  const actionLock = useRef(false)
  const settlementDialogRef = useRef<HTMLElement>(null)
  const settlementCloseRef = useRef<HTMLButtonElement>(null)
  const addonDialogRef = useRef<HTMLElement>(null)
  const activeDialog = settlementOrder ? 'settlement' : addonSelection ? 'addon' : null
  useDialogFocus(activeDialog, () => activeDialog === 'settlement' ? settlementDialogRef.current : addonDialogRef.current, () => {
    if (activeDialog === 'settlement') {
      if (!actionLock.current && settlementCloseRef.current?.disabled === false) setSettlementOrder(null)
    } else setAddonSelection(null)
  })

  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!printOrder) return
    const afterPrint = () => setPrintOrder(null)
    const printStyle = document.createElement('style')
    printStyle.dataset.receiptPrintPreferences = 'true'
    printStyle.textContent = buildReceiptPrintCss(getPrintPreferences(store.id))
    document.head.appendChild(printStyle)
    window.addEventListener('afterprint', afterPrint)
    window.print()
    return () => {
      window.removeEventListener('afterprint', afterPrint)
      printStyle.remove()
    }
  }, [printOrder, store.id])
  const [priceConflictKey,setPriceConflictKey] = useState<string|null>(null)
  const setPendingOrderAttempt = (attempt: RestaurantAttempt|null) => setAttemptState({attempt,error:''})
  const [settlementState,setSettlementState] = useState<{attempt:SettlementAttempt|null;error:string}>(() => {
    try { return {attempt:readSettlementAttempt(localStorage.getItem(settlementStorageKey),actor),error:''} }
    catch { return {attempt:null,error:'تعذر قراءة التحصيل المعلق أو التحقق من هويته. لم تُحذف البيانات.'} }
  })
  const pendingSettlement = settlementState.attempt
  function restoreSettlement() {
    if (!pendingSettlement || actionLock.current) return
    const order = workspace.orders.find(order => order.id === pendingSettlement.orderId)
    if (!order) { setOrderError('الطلب المعلق غير موجود في القائمة الحالية. حدّث بيانات المطعم أولاً.'); return }
    setSettlementOrder(order)
    setSettlementCashPaid(String(pendingSettlement.cashPaid))
    setSettlementCustomerId(pendingSettlement.customerId ?? '')
  }

  function restorePendingOrder() {
    if (!pendingOrderAttempt || actionLock.current) return
    try {
      const draft = decodeRestaurantDraft(pendingOrderAttempt)
      setCart(draft.lines)
      setCustomerLabel(draft.customerLabel)
      setTableLabel(draft.tableLabel)
      setOrderNote(draft.note)
      setOrderError('')
      setNotice('تم استعادة تفاصيل محاولة غير مؤكدة. أعد إرسالها بنفس المفتاح عند الاتصال؛ الخادم هو المرجع للأسعار وحالة الطلب.')
    } catch {
      setOrderError('تعذر استعادة تفاصيل الطلب المعلق.')
    }
  }

  useEffect(() => {
    let active = true
    loadRestaurantCustomers(store.id)
      .then((next) => { if (active) setCustomers(next) })
      .catch(() => { if (active) setCustomers([]) })
    return () => { active = false }
  }, [store.id])

  const activeItems = useMemo(() => workspace.menuItems.filter((item) => item.active), [workspace.menuItems])
  const posCategories = useMemo(() => [...new Set(activeItems.map(item => item.category.trim()))], [activeItems])
  const indexedMenu = useMemo(() => activeItems.map(item => ({
    item, category: item.category.trim(), text: (item.name + ' ' + item.category).toLowerCase(),
  })), [activeItems])
  const posItems = useMemo(() => {
    const needle = posSearch.trim().toLowerCase()
    return indexedMenu.filter(row => (posCategory === null || row.category === posCategory) && row.text.includes(needle)).map(row => row.item)
  }, [indexedMenu, posCategory, posSearch])
  const visibleOrders = useMemo(() => workspace.orders.filter(order => orderFilter === 'all' ||
    (orderFilter === 'active' ? ['new', 'preparing', 'ready'].includes(order.status) : order.status === orderFilter)), [workspace.orders, orderFilter])

  useEffect(() => {
    let active = true
    loadRestaurantWorkspace(store.id)
      .then((next) => {
        if (!active) return
        setWorkspace(next)
        try {
          localStorage.setItem(menuStorageKey, JSON.stringify(next.menuItems))
        } catch { /* Cache failure must not invalidate the server response. */ }
      })
      .catch((error: unknown) => {
        if (!active) return
        if (!navigator.onLine) {
          try {
            const raw = localStorage.getItem(menuStorageKey)
            const menuItems = raw ? JSON.parse(raw) : null
            if (Array.isArray(menuItems)) {
              setWorkspace({ ...emptyRestaurantWorkspace(), menuItems })
              setNotice('قائمة الطعام المحفوظة على الجهاز. الطلبات والأسعار تحتاج إلى تأكيد الخادم عند عودة الاتصال.')
              return
            }
          } catch { /* No usable cached menu. */ }
        }
        setNotice(restaurantFailureMessage(error, 'تعذر تحميل بيانات المطعم من الخادم.'))
      })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [store.id, menuStorageKey])

  useEffect(() => {
    if (tab !== 'kitchen' || loading) return
    let active = true
    const refresh = async () => {
      if (!active || !navigator.onLine || actionLock.current || document.hidden) return
      actionLock.current = true
      setBusy(true)
      try {
        const next = await loadRestaurantWorkspace(store.id)
        if (active) { setWorkspace(next); setKitchenRefreshFailed(false) }
      } catch {
        if (active) setKitchenRefreshFailed(true)
        // Keep the last confirmed orders visible when connectivity fails.
      } finally {
        actionLock.current = false
        setBusy(false)
      }
    }
    const offline = () => setKitchenRefreshFailed(true)
    window.addEventListener('offline', offline)
    if (!navigator.onLine) offline()
    else void refresh()
    const timer = window.setInterval(() => void refresh(), 15000)
    window.addEventListener('online', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      active = false
      window.clearInterval(timer)
      window.removeEventListener('offline', offline)
      window.removeEventListener('online', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [store.id, tab, loading])

  function resetItemForm() {
    setEditingId(null)
    setItemName('')
    setCategory('')
    setPortions([newOption()])
    setAddons([])
    setMenuError('')
  }

  function editItem(item: RestaurantMenuItem) {
    setEditingId(item.id)
    setItemName(item.name)
    setCategory(item.category)
    setPortions(item.portions.map((portion) => ({ id: portion.id, label: portion.label, price: String(portion.priceYer) })))
    setAddons(item.addons.map((addon) => ({ id: addon.id, label: addon.label, price: String(addon.priceYer) })))
    setMenuError('')
    setTab('menu')
  }

  async function saveMenuItem() {
    if (!canManageMenu || actionLock.current || !navigator.onLine) return
    actionLock.current = true
    setBusy(true)
    setMenuError('')
    setNotice('')
    try {
      const now = new Date().toISOString()
      const existing = workspace.menuItems.find((item) => item.id === editingId)
      const item: RestaurantMenuItem = {
        id: editingId ?? uid(),
        name: itemName.trim(),
        category: category.trim(),
        portions: portions.map((portion) => ({ id: portion.id, label: portion.label.trim(), priceYer: parseRestaurantPrice(portion.price) })),
        addons: addons.filter((addon) => addon.label.trim()).map((addon) => ({ id: addon.id, label: addon.label.trim(), priceYer: parseRestaurantPrice(addon.price || '0') })),
        active: existing?.active ?? true,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      }
      validateRestaurantMenuItem(item)
      setBusy(true)
      await saveRestaurantMenuItemCloud(store.id, item)
      const next = existing
        ? { ...workspace, menuItems: workspace.menuItems.map((current) => current.id === item.id ? item : current) }
        : { ...workspace, menuItems: [item, ...workspace.menuItems] }
      setWorkspace(next)
      resetItemForm()
      setNotice(existing ? 'تم تحديث الصنف في قاعدة البيانات.' : 'تم حفظ الصنف في قاعدة البيانات.')
    } catch (caught) {
      setMenuError(restaurantFailureMessage(caught, 'تعذر حفظ الصنف في قاعدة البيانات.'))
    } finally {
      actionLock.current = false
      setBusy(false)
    }
  }

  async function toggleMenuItem(item: RestaurantMenuItem) {
    if (!canManageMenu || actionLock.current || !navigator.onLine) return
    actionLock.current = true
    setBusy(true)
    const nextItem = { ...item, active: !item.active, updatedAt: new Date().toISOString() }
    try {
      await saveRestaurantMenuItemCloud(store.id, nextItem)
      setWorkspace((current) => ({ ...current, menuItems: current.menuItems.map((entry) => entry.id === item.id ? nextItem : entry) }))
      setNotice(nextItem.active ? 'تم تفعيل الصنف.' : 'تم إيقاف الصنف.')
    } catch (caught) {
      setNotice(restaurantFailureMessage(caught, 'تعذر تحديث الصنف.'))
    } finally {
      actionLock.current = false
      setBusy(false)
    }
  }

  function addCartLine(item: RestaurantMenuItem, portion: RestaurantMenuItem['portions'][number], selectedAddons: RestaurantAddon[] = []) {
    if (actionLock.current || pendingOrderAttempt) return
    setOrderError('')
    const addons = selectedAddons.map((addon) => ({
      addonId: addon.id,
      labelSnapshot: addon.label,
      unitPriceYer: addon.priceYer,
    }))
    const line: RestaurantOrderLine = {
      id: uid(),
      menuItemId: item.id,
      itemNameSnapshot: item.name,
      portionId: portion.id,
      portionLabelSnapshot: portion.label,
      quantity: 1,
      unitPriceYer: portion.priceYer,
      addons,
      lineTotalYer: calculateRestaurantLineTotal(portion.priceYer, 1, selectedAddons),
    }
    setCart((current) => [...current, line])
    setNotice('أُضيف ' + item.name + ' — ' + portion.label + (addons.length ? ' مع الإضافات المحددة' : '') + ' إلى الطلب.')
  }

  function choosePortion(item: RestaurantMenuItem, portion: RestaurantMenuItem['portions'][number]) {
    if (actionLock.current || pendingOrderAttempt) return
    if (item.addons.length === 0) {
      addCartLine(item, portion)
      return
    }
    setAddonSelection({ item, portion, selectedIds: [] })
  }

  function confirmAddonSelection() {
    if (!addonSelection) return
    const selected = addonSelection.item.addons.filter((addon) => addonSelection.selectedIds.includes(addon.id))
    addCartLine(addonSelection.item, addonSelection.portion, selected)
    setAddonSelection(null)
  }
  function changeCartQuantity(lineId: string, delta: number) {
    if (actionLock.current || pendingOrderAttempt) return
    const line = cart.find((item) => item.id === lineId)
    if (!line) return
    const quantity = line.quantity + delta
    if (quantity < 1 || quantity > 999) return
    try {
      const lineTotalYer = calculateRestaurantLineTotal(line.unitPriceYer, quantity, line.addons.map((addon) => ({ priceYer: addon.unitPriceYer })))
      setCart((current) => current.map((item) => item.id === lineId ? { ...item, quantity, lineTotalYer } : item))
      setOrderError('')
    } catch (caught) {
      setOrderError(caught instanceof Error ? caught.message : 'تعذر تعديل الكمية.')
    }
  }

  async function reviewPendingPrices() {
    if (!pendingOrderAttempt || priceConflictKey !== pendingOrderAttempt.key || actionLock.current || !navigator.onLine) return
    actionLock.current=true
    setBusy(true)
    setOrderError('')
    try {
      await withRestaurantAttemptLock(attemptStorageKey,async ()=>{
        const saved=readRestaurantAttempt(localStorage.getItem(attemptStorageKey),actor)
        if (!saved || saved.key!==priceConflictKey || saved.fingerprint!==pendingOrderAttempt.fingerprint) throw new Error('تغير الطلب المعلق. أعد فتح الشاشة.')
        const draft=JSON.parse(saved.fingerprint) as Pick<RestaurantOrder,'customerLabel'|'tableLabel'|'note'|'lines'>
        const latest=await loadRestaurantWorkspace(store.id)
        const lines=repriceRestaurantLines(draft.lines,latest.menuItems)
        const changes=lines.map((line,i)=>{
          const previous=draft.lines[i]
          return line.itemNameSnapshot+' / '+line.portionLabelSnapshot+': '+money(previous.unitPriceYer)+' ← '+money(line.unitPriceYer)+'؛ '+line.addons.map((a,j)=>a.labelSnapshot+': '+money(previous.addons[j].unitPriceYer)+' ← '+money(a.unitPriceYer)).join('، ')
        }).join('\n')
        if (!window.confirm('راجع الأسعار الأصلية ← الحالية:\n'+changes+'\nالإجمالي: '+money(calculateOrderTotal(draft.lines))+' ← '+money(calculateOrderTotal(lines))+'\nاعتماد الأسعار الجديدة للطلب المعلق؟ لن يُرسل الآن.')) return
        const updated={...saved,fingerprint:JSON.stringify({...draft,lines})}
        localStorage.setItem(attemptStorageKey,JSON.stringify(updated))
        setPendingOrderAttempt(updated)
        setCart(lines)
        setCustomerLabel(draft.customerLabel ?? '')
        setTableLabel(draft.tableLabel ?? '')
        setOrderNote(draft.note ?? '')
        setWorkspace(latest)
        setPriceConflictKey(null)
        setNotice('تم اعتماد الأسعار في المسودة فقط. أعد الإرسال بنفس المفتاح للتأكيد.')
      })
    } catch(error) { setOrderError(error instanceof Error ? error.message : 'تعذرت مراجعة الأسعار.') }
    finally { actionLock.current=false;setBusy(false) }
  }

  async function placeOrder() {
    setOrderError('')
    if (actionLock.current || attemptState.error) return
    actionLock.current = true
    setBusy(true)
    try {
      const input = {customerLabel:customerLabel.trim() || undefined,tableLabel:tableLabel.trim() || undefined,note:orderNote.trim() || undefined,lines:cart}
      calculateOrderTotal(input.lines)
      if (store.syncStatus !== 'linked') throw new Error('يلزم محل مرتبط ومصرح به.')
      await withRestaurantAttemptLock(attemptStorageKey,async () => {
        const saved = readRestaurantAttempt(localStorage.getItem(attemptStorageKey),actor)
        if (pendingOrderAttempt && saved?.key !== pendingOrderAttempt.key) throw new Error('تغير الطلب المعلق في نافذة أخرى. أعد فتح الشاشة.')
        if (!pendingOrderAttempt && saved) throw new Error('يوجد طلب محفوظ في نافذة أخرى. أعد فتح الشاشة.')
        const attempt = prepareRestaurantAttempt(JSON.stringify(input),saved,actor,()=>crypto.randomUUID())
        localStorage.setItem(attemptStorageKey,JSON.stringify(attempt))
        setPendingOrderAttempt(attempt)
        if (!navigator.onLine) {
          setNotice('حُفظ الطلب محلياً دون تأكيد أو تحصيل. أعد إرساله عند عودة الاتصال.')
          return
        }
        let receipt: Awaited<ReturnType<typeof createRestaurantOrderCloud>>
        try { receipt = await createRestaurantOrderCloud(store.id,input,attempt.key) }
        catch (error) { if (error instanceof RestaurantPriceConflictError) setPriceConflictKey(attempt.key); throw error }
        if (receipt.priceConflict && !window.confirm('هذا الطلب مسجل سابقاً بسعر مختلف. إجمالي الخادم: ' + money(receipt.totalYer) + '. هل تقر باستعادة الطلب المسجل دون إنشاء طلب جديد؟')) return
        localStorage.removeItem(attemptStorageKey)
        setPendingOrderAttempt(null)
        setPriceConflictKey(null)
        setCart([])
        setCustomerLabel('')
        setTableLabel('')
        setOrderNote('')
        setNotice('تم تأكيد الطلب في قاعدة البيانات.')
        try { setWorkspace(await loadRestaurantWorkspace(store.id)) }
        catch { setNotice('تم تأكيد الطلب، وتعذر تحديث القائمة. أعد فتح الشاشة.') }
      })
    } catch (caught) {
      setOrderError(restaurantFailureMessage(caught, 'تعذر تأكيد الطلب؛ احتفظ بالمحاولة الأصلية.'))
    } finally {
      actionLock.current = false
      setBusy(false)
    }
  }

  async function changeStatus(order: RestaurantOrder, status: 'preparing' | 'ready' | 'delivered') {
    if (actionLock.current || !navigator.onLine) return
    actionLock.current = true
    setBusy(true)
    try {
      updateRestaurantOrderStatus(workspace, order.id, status)
      await setRestaurantOrderStatusCloud(store.id, order.id, status)
      setWorkspace(await loadRestaurantWorkspace(store.id))
      setNotice(`تم تحديث حالة الطلب #${order.orderNumber} في قاعدة البيانات.`)
    } catch (caught) {
      setNotice(restaurantFailureMessage(caught, 'تعذر تحديث حالة الطلب.'))
    } finally {
      actionLock.current = false
      setBusy(false)
    }
  }

  async function settleOrder() {
    if (!settlementOrder || actionLock.current || !navigator.onLine) return
    actionLock.current = true
    setBusy(true)
    setOrderError('')
    try {
      const cashPaid = parseRestaurantPrice(settlementCashPaid)
      if (cashPaid > settlementOrder.totalYer) throw new Error('المبلغ النقدي أكبر من إجمالي الطلب.')
      const creditPaid = settlementOrder.totalYer - cashPaid
      if (creditPaid > 0 && !settlementCustomerId) throw new Error('اختر العميل قبل تسجيل أي مبلغ آجل.')
      if (!actor || settlementState.error) throw new Error('تعذر التحقق من هوية التحصيل.')
      await withRestaurantAttemptLock(settlementStorageKey,async () => {
        const saved = readSettlementAttempt(localStorage.getItem(settlementStorageKey),actor)
        if (pendingSettlement && !saved) throw new Error('تغير التحصيل في نافذة أخرى. أعد فتح الشاشة.')
        if (!pendingSettlement && saved) throw new Error('يوجد تحصيل معلق في نافذة أخرى. أعد فتح الشاشة.')
        const attempt = prepareSettlementAttempt({orderId:settlementOrder.id,dateKey:adenDateKey(),cashPaid,customerId:settlementCustomerId || undefined,actorScope:actor},saved)
        localStorage.setItem(settlementStorageKey,JSON.stringify(attempt))
        setSettlementState({attempt,error:''})
        await settleRestaurantOrderCloud(store.id,attempt.orderId,attempt.dateKey,attempt.cashPaid,attempt.customerId)
        localStorage.removeItem(settlementStorageKey)
        setSettlementState({attempt:null,error:''})
        setSettlementOrder(null)
        setSettlementCashPaid('')
        setSettlementCustomerId('')
        setNotice('تم تأكيد التحصيل دون تكرار.')
        try { setWorkspace(await loadRestaurantWorkspace(store.id)) }
        catch { setNotice('تم تأكيد التحصيل وتعذر تحديث القائمة. أعد فتح الشاشة.') }
      })
    } catch (caught) {
      setOrderError(restaurantFailureMessage(caught, 'تعذر تسجيل تحصيل طلب المطعم.'))
    } finally {
      actionLock.current = false
      setBusy(false)
    }
  }

  async function cancelOrder(order: RestaurantOrder) {
    if (actionLock.current || !navigator.onLine) return
    const reason = window.prompt('اكتب سبب إلغاء الطلب أو استرداده (3 أحرف على الأقل):')
    if (reason === null || reason.trim().length < 3) return
    actionLock.current = true
    setBusy(true)
    setOrderError('')
    try {
      const result = await cancelRestaurantOrderCloud(store.id, order.id, reason.trim(), crypto.randomUUID())
      setWorkspace(await loadRestaurantWorkspace(store.id))
      setNotice(result.refundAmount > 0
        ? 'تم إلغاء الطلب وتسجيل استرداد نقدي بقيمة ' + money(result.refundAmount) + '.'
        : 'تم إلغاء الطلب. لم يكن هناك مبلغ محصل يحتاج إلى استرداد.')
    } catch (caught) {
      setOrderError(restaurantFailureMessage(caught, 'تعذر إلغاء الطلب أو استرداده.'))
    } finally {
      actionLock.current = false
      setBusy(false)
    }
  }

  // A pending attempt may already exist on the server. Do not send automatically
  // when connectivity returns: an uncommitted request may use changed menu prices.

  const cartTotal = cart.reduce((sum, line) => sum + line.lineTotalYer, 0)
  const settlementCashPreview = (() => {
    const normalized = settlementCashPaid.trim()
      .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
      .replace(/[٬,]/g, '')
    return /^\d+$/.test(normalized) && Number.isSafeInteger(Number(normalized)) ? Number(normalized) : 0
  })()
  const settlementCreditPreview = settlementOrder
    ? Math.max(0, settlementOrder.totalYer - settlementCashPreview)
    : 0
  const ordersToday = workspace.orders.filter((order) => new Date(order.createdAt).toLocaleDateString('en-CA', { timeZone: 'Asia/Aden' }) === new Date(now).toLocaleDateString('en-CA', { timeZone: 'Asia/Aden' }))
  const orderTotalToday = ordersToday.filter((order) => order.status !== 'cancelled').reduce((sum, order) => sum + order.totalYer, 0)
  const deliveredTotalToday = ordersToday.filter((order) => order.status === 'delivered').reduce((sum, order) => sum + order.totalYer, 0)
  const openTotalToday = ordersToday.filter((order) => ['new', 'preparing', 'ready'].includes(order.status)).reduce((sum, order) => sum + order.totalYer, 0)

  return (
    <div dir="rtl" className="restaurant-premium-page mx-auto w-full max-w-[1400px] space-y-4 p-3 pb-8 sm:p-5 lg:p-7">
      <header className="restaurant-premium-header rounded-2xl bg-gradient-to-l from-ds-brand-deep to-ds-brand-mid p-4 text-white shadow-sm sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <DepthIcon icon={ChefHat} kind="kitchen" size="feature" />
            <div><h1 className="text-xl font-black sm:text-2xl">المطعم والطلبات</h1><p className="mt-1 text-sm text-white/75">قائمة الطعام، الحصص، الإضافات، والطلبات اليومية</p></div>
          </div>
          <div className="rounded-xl border border-white/15 bg-white/10 px-3 py-2 text-xs font-bold">الريال اليمني · ر.ي</div>
        </div>
        <details className="market-orders">
          <summary>طلبات اليوم · {ordersToday.length} <span>ملخص القيم</span></summary>
        <div className="restaurant-totals">
          <div className="rounded-xl bg-white/10 p-3"><p className="text-xs text-white/70">طلبات اليوم</p><p className="mt-1 text-xl font-black tabular-nums">{ordersToday.length}</p></div>
          <div className="rounded-xl bg-white/10 p-3"><p className="text-xs text-white/70">قيمة الطلبات غير الملغاة (ليست إيراداً)</p><p className="mt-1 text-xl font-black tabular-nums">{money(orderTotalToday)}</p></div>
          <div className="rounded-xl bg-white/10 p-3"><p className="text-xs text-white/70">قيمة طلبات اليوم المسلّمة (لا تعني التحصيل)</p><p className="mt-1 text-xl font-black tabular-nums">{money(deliveredTotalToday)}</p></div>
          <div className="rounded-xl bg-white/10 p-3"><p className="text-xs text-white/70">قيمة طلبات اليوم المفتوحة</p><p className="mt-1 text-xl font-black tabular-nums">{money(openTotalToday)}</p></div>
        </div>
        </details>
      </header>

      <div className="restaurant-guidance rounded-2xl border border-blue-200 bg-blue-50 p-3 text-sm leading-6 text-blue-900 dark:border-blue-800 dark:bg-blue-950/30 dark:text-blue-200">
        <strong>تنبيه محاسبي:</strong> الطلب لا يصبح إيراداً أو حركة صندوق بمجرد تسجيله أو تسليمه. سجّل التحصيل من الطلب المسلّم لتحويله إلى فاتورة وربط النقد والآجل. تكلفة مكونات الوجبات غير محسوبة من المخزون في هذه المرحلة.
      </div>
      {loading && <div role="status" className="rounded-xl bg-slate-100 p-3 text-sm font-bold text-slate-600">جارٍ تحميل قائمة المطعم وطلباته من قاعدة البيانات…</div>}
      {hasLegacyLocalData && <div role="status" className="rounded-xl border border-notice-200 bg-notice-50 p-3 text-sm leading-6 text-notice-900"><strong>تنبيه حفظ البيانات القديمة:</strong> توجد بيانات مطعم سابقة محفوظة محلياً على هذا الجهاز. لم نحذفها ولم ننقلها تلقائياً؛ الشاشة تعرض بيانات قاعدة البيانات فقط حتى لا نكرر الطلبات أو ننقل بيانات تجريبية دون مراجعة.</div>}

      {!online && <p role="status" className="ui-surface p-3 text-sm font-bold">لا يوجد اتصال: يمكنك حفظ طلب معلق محلياً دون تأكيد. لا يمكن تحديث الطلبات أو تحصيلها حتى عودة الاتصال. يمكن طباعة المستندات المؤكدة المعروضة.</p>}
      {(attemptState.error || settlementState.error) && <p role="alert">{attemptState.error || settlementState.error}</p>}
      {pendingSettlement && <div role="status" className="ui-surface p-3">يوجد تحصيل غير مؤكد محفوظ. <button type="button" disabled={busy || !online} onClick={restoreSettlement}>استعادة التحصيل الأصلي</button></div>}
      {pendingOrderAttempt && <div role="status" className="rounded-xl border border-notice-300 bg-notice-50 p-3 text-sm text-notice-950 dark:bg-notice-950 dark:text-notice-100">
        توجد محاولة طلب غير مؤكدة؛ قد تكون سُجلت بالفعل. استعد تفاصيلها الأصلية ثم أعد الإرسال يدوياً بنفس المفتاح. يُرفض اختلاف الأسعار للطلب غير المسجل، ولن يُرسل تلقائياً.
        <button type="button" disabled={busy} onClick={() => { restorePendingOrder(); setTab('orders') }} className="mt-2 block min-h-10 rounded-lg border border-current px-3 font-bold">استعادة الطلب المعلق</button>
        {priceConflictKey === pendingOrderAttempt.key && <button type="button" disabled={busy || !online} onClick={()=>void reviewPendingPrices()} className="ui-button ui-button-secondary mt-2">مراجعة الأسعار واعتمادها</button>}
      </div>}
      {notice && <div role="status" className="restaurant-notice ui-surface px-4 py-3 text-sm font-bold">{notice}</div>}

      {tab === 'orders' && <div className="market-order-jumps">
        <SectionJump target="market-order-details">تفاصيل الطلب</SectionJump>
        <SectionJump target="market-order-history">الطلبات المسجلة</SectionJump>
      </div>}
      <div role="group" aria-label="شاشات المطعم" className={`restaurant-tabs grid ${canManageMenu ? "grid-cols-3" : "grid-cols-2"} gap-2 rounded-xl border border-[var(--ds-line)] bg-[var(--ds-surface)] p-1.5`}>
        <button type="button" onClick={() => setTab('orders')} aria-pressed={tab === 'orders'} className={`${buttonClass} ${tab === 'orders' ? 'ui-button-primary' : 'ui-button-secondary'}`}><ClipboardList size={17} aria-hidden="true" /> <span>البيع السريع / الكاشير</span></button>
        <button type="button" onClick={() => { setOrderFilter('active'); setTab('kitchen') }} aria-pressed={tab === 'kitchen'} className={`${buttonClass} ${tab === 'kitchen' ? 'ui-button-primary' : 'ui-button-secondary'}`}><ChefHat size={17} aria-hidden="true" /> المطبخ</button>
        {canManageMenu && <button type="button" onClick={() => setTab('menu')} aria-pressed={tab === 'menu'} className={`${buttonClass} ${tab === 'menu' ? 'ui-button-primary' : 'ui-button-secondary'}`}><Menu size={17} aria-hidden="true" /> إدارة القائمة</button>}
      </div>

      {tab === 'menu' ? (
        <div className="restaurant-editor">
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
            <div className="mb-4 flex items-center justify-between gap-2"><h2 className="text-lg font-black text-ds-ink">{editingId ? 'تعديل الصنف' : 'إضافة صنف للقائمة'}</h2>{editingId && <button type="button" onClick={resetItemForm} className="text-sm font-bold text-slate-500">إلغاء التعديل</button>}</div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1.5 text-sm font-bold text-slate-700">اسم الصنف<input className={inputClass} value={itemName} onChange={(event) => setItemName(event.target.value)} placeholder="مثال: لحم مندي" /></label>
              <label className="space-y-1.5 text-sm font-bold text-slate-700">القسم<input className={inputClass} list="restaurant-categories" value={category} onChange={(event) => setCategory(event.target.value)} placeholder="اختر أو اكتب قسماً" /><datalist id="restaurant-categories"><option value="وجبات رئيسية" /><option value="مشويات" /><option value="مقبلات" /><option value="مشروبات" /><option value="حلويات" /></datalist></label>
            </div>
            <div className="mt-5 space-y-3">
              <div className="flex items-center justify-between"><h3 className="font-extrabold text-slate-800">أحجام الحصص وأسعارها</h3><button type="button" onClick={() => setPortions((items) => [...items, newOption()])} className="min-h-10 rounded-lg bg-teal-50 px-3 text-xs font-extrabold text-ds-action"><Plus size={15} className="inline" /> إضافة حجم</button></div>
              <div className="flex flex-wrap gap-2" aria-label="أحجام جاهزة">
                {['نفر', 'نصف نفر', 'ربع نفر', 'وجبة', 'صغير', 'وسط', 'كبير'].map((label) => (
                  <button key={label} type="button" disabled={busy || portions.some((portion) => portion.label.trim() === label)} onClick={() => setPortions((items) => {
                    if (items.some((item) => item.label.trim() === label)) return items
                    const empty = items.find((item) => !item.label.trim() && !item.price.trim())
                    return empty ? items.map((item) => item.id === empty.id ? { ...item, label } : item) : [...items, { ...newOption(), label }]
                  })} className="ui-button ui-button-secondary text-sm disabled:opacity-40">{label}</button>
                ))}
              </div>
              {portions.map((portion, index) => <div key={portion.id} className="grid grid-cols-[minmax(0,1fr)_minmax(100px,.55fr)_42px] gap-2"><input className={inputClass} value={portion.label} onChange={(event) => setPortions((items) => items.map((item) => item.id === portion.id ? { ...item, label: event.target.value } : item))} placeholder={index === 0 ? 'مثال: نفر' : 'اسم الحصة مثل نصف نفر'} /><input className={inputClass} inputMode="numeric" value={portion.price} onChange={(event) => setPortions((items) => items.map((item) => item.id === portion.id ? { ...item, price: event.target.value } : item))} placeholder="السعر" aria-label="سعر الحصة" /><button type="button" disabled={portions.length === 1} onClick={() => setPortions((items) => items.filter((item) => item.id !== portion.id))} className="flex min-h-12 items-center justify-center rounded-xl border border-slate-200 text-slate-500 disabled:opacity-30" aria-label="حذف حجم"><Trash2 size={17} /></button></div>)}
              <p className="text-xs text-slate-500">اضغط على الحجم المناسب ثم اكتب سعره، أو اكتب حجماً خاصاً بك.</p>
            </div>
            <div className="mt-5 space-y-3">
              <div className="flex items-center justify-between"><h3 className="font-extrabold text-slate-800">الإضافات المرتبطة بهذا الصنف</h3><button type="button" onClick={() => setAddons((items) => [...items, newOption()])} className="min-h-10 rounded-lg bg-teal-50 px-3 text-xs font-extrabold text-ds-action"><Plus size={15} className="inline" /> إضافة خيار</button></div>
              {addons.length === 0 && <p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-500">لا توجد إضافات لهذا الصنف حالياً.</p>}
              <div className="flex flex-wrap gap-2" aria-label="إضافات جاهزة">
                {['زيادة لحم', 'زيادة دجاج', 'جبن', 'صلصة', 'خبز', 'أرز إضافي'].map((label) => (
                  <button key={label} type="button" disabled={busy || addons.some((addon) => addon.label.trim() === label)} onClick={() => setAddons((items) => {
                    if (items.some((item) => item.label.trim() === label)) return items
                    const empty = items.find((item) => !item.label.trim() && !item.price.trim())
                    return empty ? items.map((item) => item.id === empty.id ? { ...item, label } : item) : [...items, { ...newOption(), label }]
                  })} className="ui-button ui-button-secondary text-sm disabled:opacity-40">{label}</button>
                ))}
              </div>
              <p className="text-xs text-slate-500">اختر الإضافة واكتب سعرها، أو اترك السعر فارغاً إذا كانت مجانية.</p>
              {addons.map((addon) => <div key={addon.id} className="grid grid-cols-[minmax(0,1fr)_minmax(100px,.55fr)_42px] gap-2"><input className={inputClass} value={addon.label} onChange={(event) => setAddons((items) => items.map((item) => item.id === addon.id ? { ...item, label: event.target.value } : item))} placeholder="مثال: زيادة لحم" /><input className={inputClass} inputMode="numeric" value={addon.price} onChange={(event) => setAddons((items) => items.map((item) => item.id === addon.id ? { ...item, price: event.target.value } : item))} placeholder="السعر" aria-label="سعر الإضافة" /><button type="button" onClick={() => setAddons((items) => items.filter((item) => item.id !== addon.id))} className="flex min-h-12 items-center justify-center rounded-xl border border-slate-200 text-slate-500" aria-label="حذف إضافة"><Trash2 size={17} /></button></div>)}
            </div>
            {menuError && <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm font-bold text-red-700 dark:bg-red-950/40 dark:text-red-200">{menuError}</p>}
            <button type="button" disabled={busy || loading || !online} aria-busy={busy} onClick={() => void saveMenuItem()} className="ui-button ui-button-primary mt-5 w-full"><Save size={17} /> حفظ الصنف والأحجام والإضافات</button>
          </section>

          <section className="space-y-3">
            <h2 className="text-lg font-black text-ds-ink">أصناف القائمة ({workspace.menuItems.length})</h2>
            {workspace.menuItems.length === 0 && <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500"><PackagePlus size={28} className="mx-auto mb-2" />ابدأ بإضافة أول صنف للمطعم.</div>}
            <PagedItems key={store.id} items={workspace.menuItems}>{item => <article key={item.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="font-black text-slate-900">{item.name}</p><p className="mt-1 text-xs text-slate-500">{item.category} · {item.active ? 'نشط' : 'متوقف'}</p></div><button type="button" disabled={busy || loading || !online} onClick={() => toggleMenuItem(item)} className="min-h-10 rounded-lg border border-slate-200 px-3 text-xs font-bold text-slate-600">{item.active ? 'إيقاف مؤقت' : 'تفعيل'}</button></div>
              <div className="mt-3 flex flex-wrap gap-2">{item.portions.map((portion) => <span key={portion.id} className="rounded-lg bg-slate-100 px-2.5 py-1.5 text-xs font-bold text-slate-700">{portion.label}: {money(portion.priceYer)}</span>)}</div>
              {item.addons.length > 0 && <p className="mt-2 text-xs text-slate-500">الإضافات: {item.addons.map((addon) => `${addon.label} (+${money(addon.priceYer)})`).join('، ')}</p>}
              <button type="button" onClick={() => editItem(item)} className="mt-3 min-h-10 rounded-lg border border-ds-brand-deep/15 px-3 text-xs font-extrabold text-ds-ink">تعديل الصنف</button>
            </article>}</PagedItems>
          </section>
        </div>
      ) : tab === 'orders' ? (
        <div className="restaurant-register" data-sale-layout={saleLayout}>
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
            <div className="mb-4 flex items-center gap-2"><DepthIcon icon={ShoppingBag} kind="sale" size="metric" /><h2 className="text-lg font-black text-ds-ink">البيع السريع للمطعم</h2></div>
            {cart.length > 0 && <button type="button" className="ui-button ui-button-secondary mb-3 w-full" onClick={() => { const bill = document.getElementById("restaurant-current-bill"); bill?.focus({ preventScroll: true }); bill?.scrollIntoView({ block: "start", behavior: "instant" }) }}>مراجعة الطلب · {cart.length} بند</button>}
            {activeItems.length === 0 ? <div className="rounded-xl bg-notice-50 p-4 text-sm leading-6 text-notice-900">لا توجد أصناف نشطة. أضف أصناف المطعم وأحجامها أولاً من «إدارة القائمة».{canManageMenu && <button type="button" className="ui-button ui-button-secondary mt-2 w-full" onClick={() => setTab('menu')}>إدارة القائمة وإضافة صنف</button>}</div> : <>
              <div className="mb-3 rounded-xl bg-teal-50 p-3 text-sm font-bold leading-6 text-teal-900">اضغط على الحصة المطلوبة لإضافتها مباشرة إلى السلة. لا توجد كميات مخزون أو عدّ للقطع في بيع المطعم.</div>
              <input className={inputClass} aria-label="بحث في أصناف المطعم" placeholder="ابحث عن صنف..." value={posSearch} onChange={event => setPosSearch(event.target.value)} />
              <div className="my-3 flex flex-wrap gap-2" aria-label="تصنيفات القائمة">
                {[null, ...posCategories].map(value => <button key={value === null ? 'all' : 'category:' + value} type="button" aria-pressed={posCategory === value} onClick={() => setPosCategory(value)} className={`min-h-11 rounded-xl border px-3 text-sm font-bold ${posCategory === value ? 'bg-teal-800 text-white' : 'border-slate-200 text-slate-700'}`}>{value === null ? 'الكل' : value || 'بدون تصنيف'}</button>)}
              </div>
              {posItems.length === 0 && <p role="status" className="p-4 text-sm text-slate-500">لا توجد أصناف مطابقة.</p>}
              <div className="menu-items">
                <PagedItems key={JSON.stringify([store.id,posCategory,posSearch])} items={posItems}>{item => <article key={item.id} className="rounded-2xl border border-slate-200 p-3">
                  <div className="mb-3 flex items-center justify-between gap-2"><div><h3 className="font-black text-ds-ink">{item.name}</h3>{item.category && <p className="mt-0.5 text-xs text-slate-500">{item.category}</p>}</div><span className="text-xs font-bold text-[var(--ds-muted)]">{formatPortionCount(item.portions.length)}</span></div>
                  <div className="portion-choices">
                    {item.portions.map((portion) => <button key={portion.id} type="button" disabled={busy || !!pendingOrderAttempt} onClick={() => choosePortion(item, portion)} className="flex min-h-[76px] flex-col items-center justify-center gap-1 rounded-xl border border-emerald-200 bg-emerald-50/60 p-2 text-center transition hover:border-emerald-700 hover:bg-emerald-100 active:scale-[.98] disabled:opacity-50 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100">
                      <span className="font-extrabold text-ds-ink">{portion.label}</span><strong className="text-sm tabular-nums text-ds-action">{money(portion.priceYer)}</strong><span className="text-[11px] font-bold text-slate-500">+ أضف للسلة</span>
                    </button>)}
                  </div>
                </article>}</PagedItems>
              </div>
            </>}

            <div className="my-5 border-t border-slate-100" />
            <h3 id="market-order-details" tabIndex={-1} className="mb-3 font-extrabold text-slate-800">تفاصيل الطلب</h3>
            <div className="grid gap-3 sm:grid-cols-2"><label className="space-y-1 text-sm font-bold text-slate-700">اسم العميل (اختياري)<input className={inputClass} disabled={busy || !!pendingOrderAttempt} value={customerLabel} onChange={(event) => setCustomerLabel(event.target.value)} placeholder="اسم أو رقم مختصر" /></label><label className="space-y-1 text-sm font-bold text-slate-700">رقم الطاولة / السفري<input className={inputClass} disabled={busy || !!pendingOrderAttempt} value={tableLabel} onChange={(event) => setTableLabel(event.target.value)} placeholder="مثال: طاولة 3 أو سفري" /></label></div>
            <div className="order-places" aria-label="اختيار مكان الطلب">
              {['سفري', 'توصيل', ...Array.from({ length: tableShortcutCount }, (_, index) => 'طاولة ' + (index + 1))].map((label) => {
                const activeCount = label.startsWith('طاولة ') ? workspace.orders.filter((order) => order.tableLabel?.trim() === label && ['new', 'preparing', 'ready'].includes(order.status)).length : 0
                return (
                  <button key={label} type="button" disabled={busy || !!pendingOrderAttempt} aria-pressed={tableLabel === label} onClick={() => setTableLabel(label)} className={`min-h-10 rounded-lg border px-3 text-sm font-bold disabled:opacity-40 ${tableLabel === label ? 'border-teal-600 bg-teal-50 text-teal-900' : 'border-slate-200 text-slate-700'}`}>
                    {label}{activeCount > 0 && <span className="mr-1 text-xs text-notice-700">({activeCount} طلب مفتوح)</span>}
                  </button>
                )
              })}
            </div>
            <p className="mt-1 text-xs text-slate-500">اختر مكان الطلب أو اكتب رقم طاولة آخر في الحقل أعلاه.</p>
            <label className="mt-3 block space-y-1 text-sm font-bold text-slate-700">ملاحظات الطلب<textarea className="ui-field !min-h-20 text-sm" disabled={busy || !!pendingOrderAttempt} value={orderNote} onChange={(event) => setOrderNote(event.target.value)} placeholder="ملاحظات للمطبخ أو للطلب (اختياري)" /></label>
            {orderError && <p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-sm font-bold text-red-700 dark:bg-red-950/40 dark:text-red-200">{orderError}</p>}
          </section>

          <section id="restaurant-current-bill" tabIndex={-1} style={{ scrollMarginTop: "calc(var(--workspace-header-height, 68px) + 16px)" }} className="restaurant-bill space-y-3">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <h2 className="mb-3 text-lg font-black text-ds-ink">الفاتورة الحالية / الطلب ({cart.length})</h2>
              {cart.length === 0 ? <p className="rounded-xl bg-slate-50 p-5 text-center text-sm text-slate-500">لم تضف أصنافاً بعد.</p> : <div className="space-y-2">{cart.map((line) => <div key={line.id} className="rounded-xl border border-slate-100 p-3"><div className="flex justify-between gap-2"><div className="min-w-0"><p className="font-extrabold text-slate-800">{line.itemNameSnapshot} — {line.portionLabelSnapshot}</p><p className="mt-1 text-xs text-slate-500">{line.addons.length ? line.addons.map((addon) => addon.labelSnapshot).join('، ') : ''}</p></div><strong className="shrink-0 text-sm tabular-nums">{money(line.lineTotalYer)}</strong></div><div className="mt-2 flex items-center gap-3"><button type="button" aria-label="إنقاص الكمية" disabled={busy || !!pendingOrderAttempt || line.quantity <= 1} onClick={() => changeCartQuantity(line.id, -1)} className="min-h-10 min-w-10 rounded-lg border disabled:opacity-40">−</button><strong className="tabular-nums">{line.quantity}</strong><button type="button" aria-label="زيادة الكمية" disabled={busy || !!pendingOrderAttempt || line.quantity >= 999} onClick={() => changeCartQuantity(line.id, 1)} className="min-h-10 min-w-10 rounded-lg border disabled:opacity-40">+</button></div><button type="button" disabled={busy || !!pendingOrderAttempt} onClick={() => setCart((current) => current.filter((item) => item.id !== line.id))} className="ui-button ui-button-danger mt-2 text-xs">إزالة السطر</button></div>)}</div>}
              <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3"><span className="font-bold text-slate-600">الإجمالي</span><strong className="text-xl font-black text-ds-ink tabular-nums">{money(cartTotal)}</strong></div>
              <button type="button" disabled={cart.length === 0 || busy || loading || !!attemptState.error} aria-busy={busy} onClick={() => void placeOrder()} className="ui-button ui-button-primary mt-4 w-full">{busy ? <span className="ui-button-spinner" aria-hidden="true" /> : <Check size={18} />} {busy ? 'جارٍ تنفيذ العملية…' : !online ? 'حفظ طلب معلق محلياً' : pendingOrderAttempt ? 'إعادة إرسال المحاولة الأصلية' : 'تسجيل الطلب'}</button>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><h3 className="font-black text-ds-ink">حركة الطلبات</h3><div className="mt-3 space-y-2">{(['new','preparing','ready'] as const).map((status) => <div key={status} className="flex items-center justify-between text-sm"><span className="text-slate-600">{statusLabel[status]}</span><strong className="tabular-nums">{workspace.orders.filter((order) => order.status === status).length}</strong></div>)}</div></div>
          </section>
        </div>
      ) : null}

      {tab === 'kitchen' && kitchenRefreshFailed && <p role="alert" className="rounded-xl border border-notice-300 bg-notice-50 p-3 text-sm text-notice-900">تعذر تحديث الطلبات. المعروض آخر بيانات مؤكدة وقد لا يشمل الطلبات الجديدة.</p>}
      {(tab === 'orders' || tab === 'kitchen') && <section id="market-order-history" tabIndex={-1} className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-black text-ds-ink">الطلبات المسجلة</h2><span className="text-xs text-slate-500">{workspace.orders.length} طلب مسجل في قاعدة البيانات</span></div>
        <div className="order-filters flex flex-wrap gap-2" aria-label="تصفية الطلبات">
          {(['active', 'new', 'preparing', 'ready', 'delivered', 'cancelled', 'all'] as const).map((status) => (
            <button key={status} type="button" aria-pressed={orderFilter === status} onClick={() => setOrderFilter(status)} className={`min-h-10 rounded-lg border px-3 text-sm font-bold ${orderFilter === status ? 'border-teal-600 bg-teal-50 text-teal-900' : 'border-slate-200 text-slate-700'}`}>{status === 'active' ? 'طلبات المطبخ المفتوحة' : status === 'all' ? 'كل الطلبات' : statusLabel[status]}</button>
          ))}
        </div>
        {workspace.orders.length > 0 && visibleOrders.length === 0 && <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600">لا توجد طلبات في هذه الحالة.</p>}
        {workspace.orders.length === 0 && <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">ستظهر الطلبات هنا بعد تسجيل أول طلب.</div>}
        <PagedItems key={JSON.stringify([store.id,orderFilter])} items={visibleOrders}>{order => <article key={order.id} data-status={order.status} className="order-ticket rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="font-black text-ds-ink">طلب #{order.orderNumber}</p><p className="mt-1 text-xs text-slate-500">{new Date(order.createdAt).toLocaleString('ar-YE')} · {order.tableLabel || 'بدون طاولة'}{order.customerLabel ? ` · ${order.customerLabel}` : ''}</p></div><span className="rounded-full bg-slate-100 px-3 py-1.5 text-xs font-extrabold text-slate-700">{statusLabel[order.status]}</span></div>
          {(['new', 'preparing', 'ready'].includes(order.status)) && <p className="mt-2 text-xs font-bold text-slate-600" role="timer">منذ تسجيل الطلب: {Math.max(0, Math.floor((now - Date.parse(order.createdAt)) / 60_000))} دقيقة</p>}
          <div className="mt-3 space-y-1.5">{order.lines.map((line) => <div key={line.id} className="flex justify-between gap-2 text-sm"><span className="text-slate-700">{line.quantity} × {line.itemNameSnapshot} ({line.portionLabelSnapshot}){line.addons.length ? ` + ${line.addons.map((addon) => addon.labelSnapshot).join('، ')}` : ''}</span><strong className="shrink-0 tabular-nums">{money(line.lineTotalYer)}</strong></div>)}</div>
          {order.note && <p className="mt-2 rounded-lg bg-slate-50 p-2 text-xs text-slate-600">ملاحظة: {order.note}</p>}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3"><strong className="text-lg font-black text-ds-ink">{money(order.totalYer)}</strong><div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy || loading} onClick={() => { setPrintKind(order.saleId ? 'invoice' : 'receipt'); setPrintOrder(order) }} className="min-h-10 rounded-lg border border-slate-200 px-3 text-xs font-extrabold text-slate-700">{order.saleId ? 'طباعة الفاتورة' : 'طباعة إيصال الطلب'}</button>
                        <button type="button" disabled={busy || loading} onClick={() => { setPrintKind('kitchen'); setPrintOrder(order) }} className="min-h-10 rounded-lg border border-teal-200 bg-teal-50 px-3 text-xs font-extrabold text-teal-800">طباعة تذكرة المطبخ</button>
{order.saleId && <span className={order.saleStatus === 'cancelled' ? 'rounded-lg bg-red-50 px-3 py-2 text-xs font-bold text-red-700' : 'rounded-lg bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800'}>{order.saleStatus === 'cancelled' ? 'مسترد / ملغي' : order.creditPaid ? (order.cashPaid ? 'نقدي + آجل' : 'آجل') : 'مدفوع نقداً'}</span>}
            {!order.saleId && order.status === 'delivered' && <button type="button" disabled={busy || loading || !online || !!pendingSettlement || !!settlementState.error} onClick={() => { setSettlementOrder(order); setSettlementCashPaid(String(order.totalYer)); setSettlementCustomerId(''); setOrderError('') }} className="min-h-10 rounded-lg bg-emerald-700 px-3 text-xs font-extrabold text-white">تسجيل التحصيل والفاتورة</button>}
            {order.status === 'new' && <button type="button" disabled={busy || loading || !online} onClick={() => void changeStatus(order, 'preparing')} className="min-h-10 rounded-lg bg-blue-50 px-3 text-xs font-extrabold text-blue-800">بدء التجهيز</button>}
            {order.status === 'preparing' && <button type="button" disabled={busy || loading || !online} onClick={() => void changeStatus(order, 'ready')} className="min-h-10 rounded-lg bg-emerald-50 px-3 text-xs font-extrabold text-emerald-800">جاهز</button>}
            {order.status === 'ready' && <button type="button" disabled={busy || loading || !online} onClick={() => void changeStatus(order, 'delivered')} className="min-h-10 rounded-lg bg-slate-100 px-3 text-xs font-extrabold text-slate-700">تم التسليم</button>}
            {['new','preparing','ready','delivered'].includes(order.status) && (!order.saleId || store.role === 'owner' || store.role === 'manager') && <button type="button" disabled={busy || loading || !online} onClick={() => void cancelOrder(order)} className="ui-button ui-button-danger text-xs">{order.saleId ? 'إلغاء واسترداد' : 'إلغاء الطلب'}</button>}
          </div></div>
        </article>}</PagedItems>
      </section>}
      {settlementOrder && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/55 p-3 sm:items-center" role="presentation">
          <section ref={settlementDialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="restaurant-settlement-title" aria-describedby="restaurant-settlement-description" className="ui-dialog p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="restaurant-settlement-title" className="text-lg font-black text-[var(--ds-ink)]">تحصيل فاتورة المطعم</h2>
                <p id="restaurant-settlement-description" className="mt-1 text-sm text-[var(--ds-muted)]">الطلب #{settlementOrder.orderNumber} · الإجمالي {money(settlementOrder.totalYer)}</p>
              </div>
              <button ref={settlementCloseRef} type="button" disabled={busy} onClick={() => setSettlementOrder(null)} className="ui-button ui-button-secondary text-sm">إغلاق</button>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2" aria-label="اختيار الدفع">
              <button type="button" disabled={busy || !!pendingSettlement} aria-pressed={settlementCashPreview === settlementOrder.totalYer} className="ui-button ui-button-secondary" onClick={() => setSettlementCashPaid(String(settlementOrder.totalYer))}>نقداً بالكامل</button>
              <button type="button" disabled={busy || !!pendingSettlement} aria-pressed={settlementCashPreview === 0} className="ui-button ui-button-secondary" onClick={() => setSettlementCashPaid('0')}>آجل بالكامل</button>
            </div>
            <label className="mt-4 block space-y-1 text-sm font-bold text-[var(--ds-ink)]">المبلغ المستلم نقداً · ر.ي
              <input className={inputClass} inputMode="numeric" value={settlementCashPaid} disabled={busy || !!pendingSettlement} onChange={(event) => setSettlementCashPaid(event.target.value)} />
            </label>
            <div className="mt-3 rounded-xl bg-[var(--ds-surface-soft)] p-3 text-sm">
              <div className="flex justify-between"><span>إجمالي الطلب</span><strong>{money(settlementOrder.totalYer)}</strong></div>
              <div className="mt-1 flex justify-between"><span>المتبقي آجلاً</span><strong>{money(settlementCreditPreview)}</strong></div>
            </div>
            {settlementCreditPreview > 0 && (
              <label className="mt-3 block space-y-1 text-sm font-bold text-[var(--ds-ink)]">العميل المدين
                <select className={inputClass} value={settlementCustomerId} disabled={busy || !!pendingSettlement} onChange={(event) => setSettlementCustomerId(event.target.value)}>
                  <option value="">اختر العميل</option>
                  {customers.map((customer) => <option key={customer.id} value={customer.id}>{customer.name}{customer.phone ? ' — ' + customer.phone : ''}</option>)}
                </select>
              </label>
            )}
            {orderError && <p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-sm font-bold text-red-700 dark:bg-red-950/40 dark:text-red-200">{orderError}</p>}
            <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row">
              <button type="button" disabled={busy} onClick={() => setSettlementOrder(null)} className="ui-button ui-button-secondary flex-1">إلغاء</button>
              <button type="button" disabled={busy || !online} aria-busy={busy} onClick={() => void settleOrder()} className="ui-button ui-button-primary flex-1">{busy ? 'جارٍ الحفظ…' : 'تأكيد التحصيل وإصدار الفاتورة'}</button>
            </div>
          </section>
        </div>
      )}
      {addonSelection && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/55 p-3 sm:items-center" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setAddonSelection(null) }}>
          <section ref={addonDialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="restaurant-addon-title" aria-describedby="restaurant-addon-description" className="ui-dialog p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="restaurant-addon-title" className="text-lg font-black text-[var(--ds-ink)]">إضافات الطلب</h2>
                <p id="restaurant-addon-description" className="mt-1 text-sm text-[var(--ds-muted)]">{addonSelection.item.name} — {addonSelection.portion.label}</p>
              </div>
              <button type="button" onClick={() => setAddonSelection(null)} className="ui-button ui-button-secondary text-sm">إغلاق</button>
            </div>
            <p className="mt-4 text-sm font-bold text-[var(--ds-ink)]">اختر الإضافات المطلوبة (اختياري):</p>
            <div className="mt-2 max-h-[45vh] space-y-2 overflow-y-auto overscroll-contain supports-[height:100dvh]:max-h-[45dvh]">
              {addonSelection.item.addons.map((addon) => {
                const checked = addonSelection.selectedIds.includes(addon.id)
                return (
                  <label key={addon.id} className="flex min-h-12 cursor-pointer items-center justify-between gap-3 rounded-xl border border-[var(--ds-line)] px-3 py-2">
                    <span className="flex min-w-0 items-center gap-3">
                      <input type="checkbox" checked={checked} onChange={(event) => setAddonSelection((current) => current ? {
                        ...current,
                        selectedIds: event.target.checked
                          ? [...current.selectedIds, addon.id]
                          : current.selectedIds.filter((id) => id !== addon.id),
                      } : current)} />
                      <span className="font-bold text-[var(--ds-ink)]">{addon.label}</span>
                    </span>
                    <strong className="shrink-0 text-sm tabular-nums text-ds-action">{addon.priceYer ? '+ ' + money(addon.priceYer) : 'مجاناً'}</strong>
                  </label>
                )
              })}
            </div>
            <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row">
              <button type="button" onClick={() => setAddonSelection(null)} className="ui-button ui-button-secondary flex-1">إلغاء</button>
              <button type="button" disabled={busy || !!pendingOrderAttempt} onClick={confirmAddonSelection} className="ui-button ui-button-primary flex-1">إضافة إلى الطلب</button>
            </div>
          </section>
        </div>
      )}
      {printOrder && (
        <article className="restaurant-print-receipt hidden" dir="rtl">
          <header className="border-b-2 border-slate-900 pb-4 text-center">
            {printKind !== 'kitchen' && receiptLogo(getPrintPreferences(store.id)) && <img className="receipt-logo mx-auto mb-2 h-[72px] w-[96px] object-contain" src={receiptLogo(getPrintPreferences(store.id))} alt="شعار المحل" />}
            <h1 className="text-2xl font-black">{store.name}</h1>
            {printKind !== 'kitchen' && receiptContactLines(getPrintPreferences(store.id)).map((line,index)=><p key={index} className="mt-1 text-sm break-words">{line}</p>)}
            <p className="mt-1 text-sm font-bold">{printKind === 'kitchen' ? 'تذكرة المطبخ' : printOrder.saleId ? (printOrder.saleStatus === 'cancelled' ? 'فاتورة ملغاة / مستردة' : 'فاتورة بيع مطعم') : 'إيصال طلب مطعم'}</p>
            <p className="mt-2 text-lg font-black">طلب رقم #{printOrder.orderNumber}</p>
          </header>
          <div className="grid grid-cols-2 gap-2 border-b border-slate-300 py-3 text-sm">
            <p>التاريخ: {new Date(printOrder.createdAt).toLocaleString('ar-YE')}</p>
            <p>الحالة: {statusLabel[printOrder.status]}</p>
            <p>العميل: {printOrder.customerLabel || '—'}</p>
            <p>المكان: {printOrder.tableLabel || '—'}</p>
          </div>
          <table className="mt-4 w-full border-collapse text-sm">
            <thead><tr className="border-b-2 border-slate-900 text-right"><th className="py-2">الصنف والحصة</th><th className="py-2 text-center">العدد</th>{printKind !== 'kitchen' && <th className="py-2 text-left">الإجمالي</th>}</tr></thead>
            <tbody>
              {printOrder.lines.map((line) => (
                <tr key={line.id} className="border-b border-slate-200 align-top">
                  <td className="py-3">
                    <p className="font-bold">{line.itemNameSnapshot} — {line.portionLabelSnapshot}</p>
                    <p className="mt-1 text-xs">سعر الحصة: {money(line.unitPriceYer)}</p>
                    {line.addons.map((addon) => <p key={addon.addonId} className="text-xs">+ {addon.labelSnapshot}: {money(addon.unitPriceYer)}</p>)}
                  </td>
                  <td className="py-3 text-center tabular-nums">{line.quantity}</td>
                  {printKind !== 'kitchen' && <td className="py-3 text-left font-bold tabular-nums">{money(line.lineTotalYer)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
          {printOrder.note && <p className="mt-3 border-t border-slate-300 pt-3 text-sm">ملاحظات: {printOrder.note}</p>}
          {printKind !== 'kitchen' && <div className="mt-4 border-t-2 border-slate-900 pt-3 text-left"><p className="text-xl font-black">الإجمالي: {money(printOrder.totalYer)}</p></div>}
          {printKind !== 'kitchen' && printOrder.saleId && <div className="mt-4 border-t border-slate-300 pt-3 text-sm"><p>المدفوع نقداً: {money(printOrder.cashPaid ?? 0)}</p><p>المدفوع آجلاً: {money(printOrder.creditPaid ?? 0)}</p><p className="font-bold">حالة الفاتورة: {printOrder.saleStatus === 'cancelled' ? 'ملغاة ومستردة' : printOrder.creditPaid ? 'يوجد رصيد آجل' : 'مدفوعة بالكامل'}</p>{printOrder.saleStatus === 'cancelled' && <p className="font-bold">المبلغ المسترد نقداً: {money(printOrder.refundAmount ?? 0)}</p>}</div>}{printKind !== 'kitchen' && !printOrder.saleId && <p className="mt-6 border-t border-dashed border-slate-400 pt-3 text-center text-xs font-bold">هذا إيصال طلب فقط — لا يثبت استلام المبلغ ولا ينشئ حركة صندوق.</p>}
          {printKind === 'kitchen' ? <p className="mt-2 text-center text-xs">شكراً لزيارتكم</p> : <p className="mt-2 text-center text-xs receipt-custom-footer">{receiptFooter(getPrintPreferences(store.id), defaultReceiptFooter(store.activity))}</p>}
        </article>
      )}
    </div>
  )
}
