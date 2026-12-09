import { useMemo, useState } from 'react'
import { Check, ChefHat, CirclePlus, ClipboardList, Menu, PackagePlus, Plus, Save, ShoppingBag, Trash2 } from 'lucide-react'
import { formatMoney, parseIntegerAmount } from '../../domain/money'
import {
  calculateRestaurantLineTotal,
  createRestaurantOrder,
  emptyRestaurantWorkspace,
  parseRestaurantPrice,
  readRestaurantWorkspace,
  updateRestaurantOrderStatus,
  validateRestaurantMenuItem,
  writeRestaurantWorkspace,
  type RestaurantAddon,
  type RestaurantMenuItem,
  type RestaurantOrder,
  type RestaurantOrderLine,
  type RestaurantPortion,
  type RestaurantWorkspaceData,
} from '../../domain/restaurantOrders'
import type { Store } from '../../domain/types'

interface Props { store: Store }
type Tab = 'orders' | 'menu'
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

const inputClass = 'min-h-12 w-full rounded-xl border border-slate-200 bg-white px-3 text-base font-semibold text-slate-800 outline-none focus:border-[#e8590c] focus:ring-2 focus:ring-orange-100'
const buttonClass = 'inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-4 text-sm font-extrabold transition disabled:cursor-not-allowed disabled:opacity-50'

function newOption(): DraftOption { return { id: uid(), label: '', price: '' } }

export function RestaurantScreen({ store }: Props) {
  const [workspace, setWorkspace] = useState<RestaurantWorkspaceData>(() => readRestaurantWorkspace(store.id))
  const [tab, setTab] = useState<Tab>('orders')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [itemName, setItemName] = useState('')
  const [category, setCategory] = useState('')
  const [portions, setPortions] = useState<DraftOption[]>([newOption()])
  const [addons, setAddons] = useState<DraftOption[]>([])
  const [menuError, setMenuError] = useState('')
  const [notice, setNotice] = useState('')
  const [selectedItemId, setSelectedItemId] = useState('')
  const [selectedPortionId, setSelectedPortionId] = useState('')
  const [selectedAddonIds, setSelectedAddonIds] = useState<string[]>([])
  const [quantity, setQuantity] = useState('1')
  const [customerLabel, setCustomerLabel] = useState('')
  const [tableLabel, setTableLabel] = useState('')
  const [orderNote, setOrderNote] = useState('')
  const [cart, setCart] = useState<RestaurantOrderLine[]>([])
  const [orderError, setOrderError] = useState('')
  const [busy, setBusy] = useState(false)

  const activeItems = useMemo(() => workspace.menuItems.filter((item) => item.active), [workspace.menuItems])
  const selectedItem = activeItems.find((item) => item.id === selectedItemId)
  const selectedPortion = selectedItem?.portions.find((portion) => portion.id === selectedPortionId)

  function persist(next: RestaurantWorkspaceData) {
    writeRestaurantWorkspace(store.id, next)
    setWorkspace(next)
  }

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

  function saveMenuItem() {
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
      const next = existing
        ? { ...workspace, menuItems: workspace.menuItems.map((current) => current.id === item.id ? item : current) }
        : { ...workspace, menuItems: [item, ...workspace.menuItems] }
      persist(next)
      resetItemForm()
      setNotice(existing ? 'تم تحديث الصنف وأحجامه وإضافاته.' : 'تم حفظ الصنف في قائمة المطعم.')
    } catch (caught) {
      setMenuError(caught instanceof Error ? caught.message : 'تعذر حفظ الصنف.')
    }
  }

  function toggleMenuItem(item: RestaurantMenuItem) {
    const next = { ...workspace, menuItems: workspace.menuItems.map((current) =>
      current.id === item.id ? { ...current, active: !current.active, updatedAt: new Date().toISOString() } : current,
    ) }
    persist(next)
  }

  function addCartLine() {
    setOrderError('')
    if (!selectedItem || !selectedPortion) {
      setOrderError('اختر الصنف وحجم الحصة أولاً.')
      return
    }
    const count = Number(quantity)
    if (!Number.isSafeInteger(count) || count < 1 || count > 999) {
      setOrderError('أدخل كمية صحيحة من 1 إلى 999.')
      return
    }
    const chosenAddons = selectedItem.addons.filter((addon) => selectedAddonIds.includes(addon.id))
    const lineTotalYer = calculateRestaurantLineTotal(selectedPortion.priceYer, count, chosenAddons)
    const line: RestaurantOrderLine = {
      id: uid(),
      menuItemId: selectedItem.id,
      itemNameSnapshot: selectedItem.name,
      portionId: selectedPortion.id,
      portionLabelSnapshot: selectedPortion.label,
      quantity: count,
      unitPriceYer: selectedPortion.priceYer,
      addons: chosenAddons.map((addon) => ({ addonId: addon.id, labelSnapshot: addon.label, unitPriceYer: addon.priceYer })),
      lineTotalYer,
    }
    setCart((current) => [...current, line])
    setSelectedAddonIds([])
    setQuantity('1')
  }

  function placeOrder() {
    setOrderError('')
    if (busy) return
    setBusy(true)
    try {
      const next = createRestaurantOrder(workspace, {
        customerLabel: customerLabel.trim() || undefined,
        tableLabel: tableLabel.trim() || undefined,
        note: orderNote.trim() || undefined,
        lines: cart,
        totalYer: 0,
      })
      persist(next)
      setCart([])
      setCustomerLabel('')
      setTableLabel('')
      setOrderNote('')
      setNotice('تم تسجيل الطلب وحفظه على هذا الجهاز.')
    } catch (caught) {
      setOrderError(caught instanceof Error ? caught.message : 'تعذر تسجيل الطلب.')
    } finally {
      setBusy(false)
    }
  }

  function changeStatus(order: RestaurantOrder, status: 'preparing' | 'ready' | 'delivered' | 'cancelled') {
    try {
      persist(updateRestaurantOrderStatus(workspace, order.id, status))
      setNotice(`تم تحديث حالة الطلب #${order.orderNumber}.`)
    } catch (caught) {
      setNotice(caught instanceof Error ? caught.message : 'تعذر تحديث حالة الطلب.')
    }
  }

  const cartTotal = cart.reduce((sum, line) => sum + line.lineTotalYer, 0)
  const ordersToday = workspace.orders.filter((order) => order.createdAt.slice(0, 10) === new Date().toISOString().slice(0, 10))
  const orderTotalToday = ordersToday.filter((order) => order.status !== 'cancelled').reduce((sum, order) => sum + order.totalYer, 0)

  return (
    <div dir="rtl" className="mx-auto w-full max-w-[1400px] space-y-4 p-3 pb-8 sm:p-5 lg:p-7">
      <header className="rounded-2xl bg-gradient-to-l from-[#0f2a47] to-[#214668] p-4 text-white shadow-sm sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/10"><ChefHat size={25} /></span>
            <div><h1 className="text-xl font-black sm:text-2xl">المطعم والطلبات</h1><p className="mt-1 text-sm text-white/75">قائمة الطعام، الحصص، الإضافات، والطلبات اليومية</p></div>
          </div>
          <div className="rounded-xl border border-white/15 bg-white/10 px-3 py-2 text-xs font-bold">الريال اليمني · ر.ي</div>
        </div>
        <div className="mt-5 grid grid-cols-2 gap-2 sm:max-w-lg">
          <div className="rounded-xl bg-white/10 p-3"><p className="text-xs text-white/70">طلبات اليوم</p><p className="mt-1 text-xl font-black tabular-nums">{ordersToday.length}</p></div>
          <div className="rounded-xl bg-white/10 p-3"><p className="text-xs text-white/70">إجمالي الطلبات غير الملغاة</p><p className="mt-1 text-xl font-black tabular-nums">{money(orderTotalToday)}</p></div>
        </div>
      </header>

      <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3 text-sm leading-6 text-amber-900">
        <strong>تنبيه مهم:</strong> هذه المرحلة تحفظ قائمة المطعم والطلبات محلياً على هذا الجهاز فقط. لم يتم ربطها بعد بمبيعات التطبيق أو الصندوق أو المزامنة السحابية؛ لذلك لا تُعامل إجمالياتها كإيراد محاسبي.
      </div>

      {notice && <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-800">{notice}</div>}

      <div className="grid grid-cols-2 gap-2 rounded-xl border border-slate-200 bg-white p-1.5">
        <button type="button" onClick={() => setTab('orders')} className={`${buttonClass} ${tab === 'orders' ? 'bg-[#0f2a47] text-white' : 'text-slate-600 hover:bg-slate-50'}`}><ClipboardList size={17} /> تسجيل الطلبات</button>
        <button type="button" onClick={() => setTab('menu')} className={`${buttonClass} ${tab === 'menu' ? 'bg-[#0f2a47] text-white' : 'text-slate-600 hover:bg-slate-50'}`}><Menu size={17} /> إدارة القائمة</button>
      </div>

      {tab === 'menu' ? (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(340px,.8fr)]">
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
            <div className="mb-4 flex items-center justify-between gap-2"><h2 className="text-lg font-black text-[#0f2a47]">{editingId ? 'تعديل الصنف' : 'إضافة صنف للقائمة'}</h2>{editingId && <button type="button" onClick={resetItemForm} className="text-sm font-bold text-slate-500">إلغاء التعديل</button>}</div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1.5 text-sm font-bold text-slate-700">اسم الصنف<input className={inputClass} value={itemName} onChange={(event) => setItemName(event.target.value)} placeholder="مثال: لحم مندي" /></label>
              <label className="space-y-1.5 text-sm font-bold text-slate-700">القسم<input className={inputClass} list="restaurant-categories" value={category} onChange={(event) => setCategory(event.target.value)} placeholder="اختر أو اكتب قسماً" /><datalist id="restaurant-categories"><option value="وجبات رئيسية" /><option value="مشويات" /><option value="مقبلات" /><option value="مشروبات" /><option value="حلويات" /></datalist></label>
            </div>
            <div className="mt-5 space-y-3">
              <div className="flex items-center justify-between"><h3 className="font-extrabold text-slate-800">أحجام الحصص وأسعارها</h3><button type="button" onClick={() => setPortions((items) => [...items, newOption()])} className="min-h-10 rounded-lg bg-orange-50 px-3 text-xs font-extrabold text-[#b9470b]"><Plus size={15} className="inline" /> إضافة حجم</button></div>
              {portions.map((portion, index) => <div key={portion.id} className="grid grid-cols-[minmax(0,1fr)_minmax(100px,.55fr)_42px] gap-2"><input className={inputClass} value={portion.label} onChange={(event) => setPortions((items) => items.map((item) => item.id === portion.id ? { ...item, label: event.target.value } : item))} placeholder={index === 0 ? 'مثال: نفر' : 'اسم الحصة مثل نصف نفر'} /><input className={inputClass} inputMode="numeric" value={portion.price} onChange={(event) => setPortions((items) => items.map((item) => item.id === portion.id ? { ...item, price: event.target.value } : item))} placeholder="السعر" aria-label="سعر الحصة" /><button type="button" disabled={portions.length === 1} onClick={() => setPortions((items) => items.filter((item) => item.id !== portion.id))} className="flex min-h-12 items-center justify-center rounded-xl border border-slate-200 text-slate-500 disabled:opacity-30" aria-label="حذف حجم"><Trash2 size={17} /></button></div>)}
              <p className="text-xs text-slate-500">أسماء مرنة: نفر، نصف نفر، ربع نفر، أو أي مسمى يكتبه صاحب المطعم.</p>
            </div>
            <div className="mt-5 space-y-3">
              <div className="flex items-center justify-between"><h3 className="font-extrabold text-slate-800">الإضافات المرتبطة بهذا الصنف</h3><button type="button" onClick={() => setAddons((items) => [...items, newOption()])} className="min-h-10 rounded-lg bg-orange-50 px-3 text-xs font-extrabold text-[#b9470b]"><Plus size={15} className="inline" /> إضافة خيار</button></div>
              {addons.length === 0 && <p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-500">لا توجد إضافات لهذا الصنف حالياً.</p>}
              {addons.map((addon) => <div key={addon.id} className="grid grid-cols-[minmax(0,1fr)_minmax(100px,.55fr)_42px] gap-2"><input className={inputClass} value={addon.label} onChange={(event) => setAddons((items) => items.map((item) => item.id === addon.id ? { ...item, label: event.target.value } : item))} placeholder="مثال: زيادة لحم" /><input className={inputClass} inputMode="numeric" value={addon.price} onChange={(event) => setAddons((items) => items.map((item) => item.id === addon.id ? { ...item, price: event.target.value } : item))} placeholder="السعر" aria-label="سعر الإضافة" /><button type="button" onClick={() => setAddons((items) => items.filter((item) => item.id !== addon.id))} className="flex min-h-12 items-center justify-center rounded-xl border border-slate-200 text-slate-500" aria-label="حذف إضافة"><Trash2 size={17} /></button></div>)}
            </div>
            {menuError && <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm font-bold text-red-700">{menuError}</p>}
            <button type="button" onClick={saveMenuItem} className={`${buttonClass} mt-5 w-full bg-[#e8590c] text-white hover:bg-[#c94d0b]`}><Save size={17} /> حفظ الصنف والأحجام والإضافات</button>
          </section>

          <section className="space-y-3">
            <h2 className="text-lg font-black text-[#0f2a47]">أصناف القائمة ({workspace.menuItems.length})</h2>
            {workspace.menuItems.length === 0 && <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500"><PackagePlus size={28} className="mx-auto mb-2" />ابدأ بإضافة أول صنف للمطعم.</div>}
            {workspace.menuItems.map((item) => <article key={item.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="font-black text-slate-900">{item.name}</p><p className="mt-1 text-xs text-slate-500">{item.category} · {item.active ? 'نشط' : 'متوقف'}</p></div><button type="button" onClick={() => toggleMenuItem(item)} className="min-h-10 rounded-lg border border-slate-200 px-3 text-xs font-bold text-slate-600">{item.active ? 'إيقاف مؤقت' : 'تفعيل'}</button></div>
              <div className="mt-3 flex flex-wrap gap-2">{item.portions.map((portion) => <span key={portion.id} className="rounded-lg bg-slate-100 px-2.5 py-1.5 text-xs font-bold text-slate-700">{portion.label}: {money(portion.priceYer)}</span>)}</div>
              {item.addons.length > 0 && <p className="mt-2 text-xs text-slate-500">الإضافات: {item.addons.map((addon) => `${addon.label} (+${money(addon.priceYer)})`).join('، ')}</p>}
              <button type="button" onClick={() => editItem(item)} className="mt-3 min-h-10 rounded-lg border border-[#0f2a47]/15 px-3 text-xs font-extrabold text-[#0f2a47]">تعديل الصنف</button>
            </article>)}
          </section>
        </div>
      ) : (
        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.1fr)_minmax(320px,.9fr)]">
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
            <div className="mb-4 flex items-center gap-2"><ShoppingBag size={20} className="text-[#e8590c]" /><h2 className="text-lg font-black text-[#0f2a47]">طلب جديد</h2></div>
            {activeItems.length === 0 ? <div className="rounded-xl bg-amber-50 p-4 text-sm leading-6 text-amber-900">لا توجد أصناف نشطة. أضف أصناف المطعم وأحجامها أولاً من «إدارة القائمة».</div> : <>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1.5 text-sm font-bold text-slate-700">الصنف<select className={inputClass} value={selectedItemId} onChange={(event) => { setSelectedItemId(event.target.value); setSelectedPortionId(''); setSelectedAddonIds([]) }}><option value="">اختر الصنف</option>{activeItems.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
                <label className="space-y-1.5 text-sm font-bold text-slate-700">الحصة<select className={inputClass} value={selectedPortionId} onChange={(event) => setSelectedPortionId(event.target.value)} disabled={!selectedItem}><option value="">اختر الحصة</option>{selectedItem?.portions.map((portion) => <option key={portion.id} value={portion.id}>{portion.label} — {money(portion.priceYer)}</option>)}</select></label>
              </div>
              {selectedItem && selectedItem.addons.length > 0 && <div className="mt-4 rounded-xl border border-slate-200 p-3"><h3 className="mb-2 text-sm font-extrabold text-slate-800">الإضافات</h3><div className="grid gap-2 sm:grid-cols-2">{selectedItem.addons.map((addon) => <label key={addon.id} className="flex min-h-11 items-center gap-2 rounded-lg bg-slate-50 px-3 text-sm font-semibold"><input type="checkbox" checked={selectedAddonIds.includes(addon.id)} onChange={(event) => setSelectedAddonIds((current) => event.target.checked ? [...current, addon.id] : current.filter((id) => id !== addon.id))} className="h-5 w-5 accent-[#e8590c]" /><span className="flex-1">{addon.label}</span><span className="text-xs text-slate-500">+{money(addon.priceYer)}</span></label>)}</div></div>}
              <div className="mt-3 flex flex-wrap items-end gap-2"><label className="min-w-24 flex-1 space-y-1 text-sm font-bold text-slate-700">الكمية<input className={inputClass} inputMode="numeric" value={quantity} onChange={(event) => setQuantity(event.target.value)} /></label><div className="flex-1 text-sm text-slate-500">{selectedPortion ? <p className="pb-3">سعر الحصة: <strong className="text-slate-800">{money(selectedPortion.priceYer)}</strong></p> : <p className="pb-3">اختر الحصة لعرض سعرها.</p>}</div><button type="button" onClick={addCartLine} className={`${buttonClass} flex-1 bg-[#0f2a47] text-white`}><CirclePlus size={18} /> إضافة للطلب</button></div>
            </>}
            <div className="my-5 border-t border-slate-100" />
            <h3 className="mb-3 font-extrabold text-slate-800">تفاصيل الطلب</h3>
            <div className="grid gap-3 sm:grid-cols-2"><label className="space-y-1 text-sm font-bold text-slate-700">اسم العميل (اختياري)<input className={inputClass} value={customerLabel} onChange={(event) => setCustomerLabel(event.target.value)} placeholder="اسم أو رقم مختصر" /></label><label className="space-y-1 text-sm font-bold text-slate-700">رقم الطاولة / السفري<input className={inputClass} value={tableLabel} onChange={(event) => setTableLabel(event.target.value)} placeholder="مثال: طاولة 3 أو سفري" /></label></div>
            <label className="mt-3 block space-y-1 text-sm font-bold text-slate-700">ملاحظات الطلب<textarea className="min-h-20 w-full rounded-xl border border-slate-200 p-3 text-sm outline-none focus:border-[#e8590c]" value={orderNote} onChange={(event) => setOrderNote(event.target.value)} placeholder="ملاحظات للمطبخ أو للطلب (اختياري)" /></label>
            {orderError && <p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-sm font-bold text-red-700">{orderError}</p>}
          </section>

          <section className="space-y-3">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <h2 className="mb-3 text-lg font-black text-[#0f2a47]">سلة الطلب ({cart.length})</h2>
              {cart.length === 0 ? <p className="rounded-xl bg-slate-50 p-5 text-center text-sm text-slate-500">لم تضف أصنافاً بعد.</p> : <div className="space-y-2">{cart.map((line) => <div key={line.id} className="rounded-xl border border-slate-100 p-3"><div className="flex justify-between gap-2"><div className="min-w-0"><p className="font-extrabold text-slate-800">{line.itemNameSnapshot} — {line.portionLabelSnapshot}</p><p className="mt-1 text-xs text-slate-500">الكمية: {line.quantity}{line.addons.length ? ` · ${line.addons.map((addon) => addon.labelSnapshot).join('، ')}` : ''}</p></div><strong className="shrink-0 text-sm tabular-nums">{money(line.lineTotalYer)}</strong></div><button type="button" onClick={() => setCart((current) => current.filter((item) => item.id !== line.id))} className="mt-2 text-xs font-bold text-red-600">إزالة السطر</button></div>)}</div>}
              <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3"><span className="font-bold text-slate-600">الإجمالي</span><strong className="text-xl font-black text-[#0f2a47] tabular-nums">{money(cartTotal)}</strong></div>
              <button type="button" disabled={cart.length === 0 || busy} onClick={placeOrder} className={`${buttonClass} mt-4 w-full bg-[#e8590c] text-white hover:bg-[#c94d0b]`}><Check size={18} /> تسجيل الطلب</button>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><h3 className="font-black text-[#0f2a47]">حركة الطلبات</h3><div className="mt-3 space-y-2">{(['new','preparing','ready'] as const).map((status) => <div key={status} className="flex items-center justify-between text-sm"><span className="text-slate-600">{statusLabel[status]}</span><strong className="tabular-nums">{workspace.orders.filter((order) => order.status === status).length}</strong></div>)}</div></div>
          </section>
        </div>
      )}

      {tab === 'orders' && <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-black text-[#0f2a47]">الطلبات المسجلة</h2><span className="text-xs text-slate-500">{workspace.orders.length} طلب محفوظ محلياً</span></div>
        {workspace.orders.length === 0 && <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">ستظهر الطلبات هنا بعد تسجيل أول طلب.</div>}
        {workspace.orders.map((order) => <article key={order.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="font-black text-[#0f2a47]">طلب #{order.orderNumber}</p><p className="mt-1 text-xs text-slate-500">{new Date(order.createdAt).toLocaleString('ar-YE')} · {order.tableLabel || 'بدون طاولة'}{order.customerLabel ? ` · ${order.customerLabel}` : ''}</p></div><span className="rounded-full bg-slate-100 px-3 py-1.5 text-xs font-extrabold text-slate-700">{statusLabel[order.status]}</span></div>
          <div className="mt-3 space-y-1.5">{order.lines.map((line) => <div key={line.id} className="flex justify-between gap-2 text-sm"><span className="text-slate-700">{line.quantity} × {line.itemNameSnapshot} ({line.portionLabelSnapshot}){line.addons.length ? ` + ${line.addons.map((addon) => addon.labelSnapshot).join('، ')}` : ''}</span><strong className="shrink-0 tabular-nums">{money(line.lineTotalYer)}</strong></div>)}</div>
          {order.note && <p className="mt-2 rounded-lg bg-slate-50 p-2 text-xs text-slate-600">ملاحظة: {order.note}</p>}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3"><strong className="text-lg font-black text-[#0f2a47]">{money(order.totalYer)}</strong><div className="flex flex-wrap gap-2">
            {order.status === 'new' && <button type="button" onClick={() => changeStatus(order, 'preparing')} className="min-h-10 rounded-lg bg-blue-50 px-3 text-xs font-extrabold text-blue-800">بدء التجهيز</button>}
            {order.status === 'preparing' && <button type="button" onClick={() => changeStatus(order, 'ready')} className="min-h-10 rounded-lg bg-emerald-50 px-3 text-xs font-extrabold text-emerald-800">جاهز</button>}
            {order.status === 'ready' && <button type="button" onClick={() => changeStatus(order, 'delivered')} className="min-h-10 rounded-lg bg-slate-100 px-3 text-xs font-extrabold text-slate-700">تم التسليم</button>}
            {['new','preparing','ready'].includes(order.status) && <button type="button" onClick={() => changeStatus(order, 'cancelled')} className="min-h-10 rounded-lg border border-red-100 px-3 text-xs font-extrabold text-red-700">إلغاء الطلب</button>}
          </div></div>
        </article>)}
      </section>}
    </div>
  )
}
