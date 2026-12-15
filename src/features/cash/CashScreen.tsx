import { PagedItems } from '../../components/PagedItems'
import { useScopedFlag } from '../../components/useScopedFlag'
import { FeatureTitle } from '../../components/ui'
import { useOperationTarget } from '../../components/useOperationTarget'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDownLeft, ArrowUpLeft, Banknote, CheckCircle2, Clock3, Wallet, AlertTriangle } from 'lucide-react'
import { LatestRead } from '../../components/latestRead'
import { loadCashSnapshot } from './loadCashSnapshot'
import { acknowledgeCompletedOperationIntent, discardPendingOperationIntent, executeWithOperationIntent, listPendingOperationIntents } from '../../data/operationIntents'
import type { OperationIntentRecord } from '../../data/db'
import { PendingOperationIntents } from '../../components/PendingOperationIntents'
import { closeDay } from '../../domain/closing'
import { adenDateKey } from '../../domain/ledger'
import { useBusinessDay } from '../../components/useBusinessDay'
import { createExpense, createWithdrawal } from '../../domain/operations'
import { formatMoney, parseIntegerAmount } from '../../domain/money'
import type { CashAccount, CashMovement, DayClose, Expense, Store } from '../../domain/types'

interface Props { store: Store }

function cashMovementLabel(type: CashMovement['type']): string {
  const labels: Record<CashMovement['type'], string> = {
    sale: 'مبيعات نقدية',
    purchase: 'شراء بضاعة',
    customer_payment: 'تسديد عميل',
    supplier_payment: 'تسديد مورد',
    expense: 'مصروف',
    withdrawal: 'سحب شخصي',
    opening: 'رصيد افتتاحي',
    sale_return: 'مرتجع بيع',
    purchase_return: 'مرتجع شراء',
    damage: 'تالف',
    stock_count: 'تسوية جرد',
    sale_cancel: 'إلغاء بيع',
    purchase_cancel: 'إلغاء شراء',
    employee_payment: 'صرف راتب عامل',
    employee_advance_issued: 'إعطاء سلفة لعامل',
    employee_advance_repayment: 'استرجاع سلفة من عامل',
    employee_reversal: 'تصحيح عملية عامل',
  }
  return labels[type]
}

export function CashScreen(props: Props) {
  return <ScopedCashScreen key={props.store.id} {...props} />
}

function ScopedCashScreen({ store }: Props) {
  useOperationTarget('record-expense')
  useOperationTarget('close-day')
  const [cash, setCash] = useState<CashAccount | null>(null)
  const [loading, setLoading] = useScopedFlag(store.id, true)
  const [loadError, setLoadError] = useState('')
  const [readGate] = useState(() => new LatestRead())
  const [movements, setMovements] = useState<CashMovement[]>([])
  const [movementFilter, setMovementFilter] = useState<'all' | 'in' | 'out'>('all')
  const [expenses, setExpenses] = useState<Expense[]>([])
  const [amount, setAmount] = useState('')
  const [category, setCategory] = useState('')
  const [note, setNote] = useState('')
  const dayKey = useBusinessDay()
  const [snapshotDay, setSnapshotDay] = useState('')
  const [closeDraft, setCloseDraft] = useState({ dayKey: '', actual: '', note: '' })
  const actual = closeDraft.dayKey === dayKey ? closeDraft.actual : ''
  const closeNote = closeDraft.dayKey === dayKey ? closeDraft.note : ''
  const setActual = (value: string) => setCloseDraft(draft => ({ dayKey, actual: value, note: draft.dayKey === dayKey ? draft.note : '' }))
  const setCloseNote = (value: string) => setCloseDraft(draft => ({ dayKey, actual: draft.dayKey === dayKey ? draft.actual : '', note: value }))
  const cashActionLock = useRef(false)
  const [close, setClose] = useState<DayClose | null>(null)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [savingAction, setSavingAction] = useState<'expense' | 'withdrawal' | 'close' | null>(null)
  const [pendingIntents, setPendingIntents] = useState<OperationIntentRecord[]>([])
  const [pendingCashAction, setPendingCashAction] = useState<'expense' | 'withdrawal' | null>(null)
  const [recoveryRevision, setRecoveryRevision] = useState(0)

  const read = useCallback(() => readGate.run(
    () => loadCashSnapshot(store.id, dayKey),
    result => {
      if (result.ok) {
        setLoadError('')
        setCash(result.data.cash)
        setMovements(result.data.movements)
        setExpenses(result.data.expenses)
        setClose(result.data.close)
        setSnapshotDay(result.data.dateKey)
      } else setLoadError(result.error)
      setLoading(false)
    },
    'تعذر تحميل بيانات الصندوق',
  ), [store.id, dayKey, readGate, setLoading])

  async function reload() {
    setLoading(true)
    setLoadError('')
    await read()
  }

  useEffect(() => {
    void read()
    return () => readGate.invalidate()
  }, [readGate, read])

  const dataReady = !loading && !loadError && snapshotDay === dayKey
  const busy = savingAction !== null
  const closingStatus = !dataReady ? (loading ? 'جارٍ التحقق' : 'غير متاح') : close ? 'تم إقفال اليوم' : 'اليوم مفتوح'
  const balanceLabel = dataReady && cash ? formatMoney(cash.balance) : '—'
  const openingLabel = dataReady && cash ? formatMoney(cash.openingBalance) : '—'

  useEffect(() => {
    let active = true
    async function restorePendingCash() {
      const pending = (await listPendingOperationIntents(store.id)).filter((intent) => intent.operationType === 'expense' || intent.operationType === 'withdrawal')
      if (!active) return
      setPendingIntents(pending)
      const latest = pending.filter((intent) => intent.executionState !== 'completed').slice(-1)[0]
      if (!latest) return
      const command = latest.payload as { amount: number; note?: string; category?: string }
      setPendingCashAction(latest.operationType === 'withdrawal' ? 'withdrawal' : 'expense')
      setAmount(String(command.amount))
      setNote(command.note ?? '')
      setCategory(command.category ?? '')
      setError('تمت استعادة مسودة حركة نقدية غير مكتملة. راجعها ثم أعد المحاولة أو تجاهلها.')
    }
    void restorePendingCash().catch((caught) => {
      if (active) setError(caught instanceof Error ? caught.message : 'تعذرت استعادة مسودة الحركة النقدية')
    })
    return () => { active = false }
  }, [store.id, recoveryRevision])

  async function acknowledgeCompleted(intent: OperationIntentRecord) {
    await acknowledgeCompletedOperationIntent(intent.id)
    const remaining = (await listPendingOperationIntents(store.id)).filter((item) => item.operationType === 'expense' || item.operationType === 'withdrawal')
    setPendingIntents(remaining)
    if (remaining.length > 0) setRecoveryRevision((value) => value + 1)
  }

  async function discardPending(intent: OperationIntentRecord) {
    await discardPendingOperationIntent(intent.id)
    const remaining = (await listPendingOperationIntents(store.id)).filter((item) => item.operationType === 'expense' || item.operationType === 'withdrawal')
    setPendingIntents(remaining)
    if (remaining.length > 0) setRecoveryRevision((value) => value + 1)
    else {
      setAmount('')
      setNote('')
      setCategory('')
      setPendingCashAction(null)
    }
  }

  async function addExpense(withdrawal = false) {
    setError('')
    setSuccess('')
    if (cashActionLock.current || !dataReady || adenDateKey() !== dayKey) return
    if (close && !pendingCashAction) { setError('اليوم مقفل؛ لا يمكن إضافة حركة جديدة لهذا اليوم'); return }
    if (pendingCashAction && pendingCashAction !== (withdrawal ? 'withdrawal' : 'expense')) {
      setError('أكمل نوع الحركة المحفوظة نفسه أو تجاهل المسودة أولاً')
      return
    }
    cashActionLock.current = true
    setSavingAction(withdrawal ? 'withdrawal' : 'expense')
    try {
      const value = parseIntegerAmount(amount)
      if (withdrawal) {
        const command = { storeId: store.id, amount: value, note: note || 'سحب شخصي' }
        await executeWithOperationIntent(
          { storeId: store.id, operationType: 'withdrawal', payload: command },
          (idempotencyKey) => createWithdrawal({ ...command, idempotencyKey }),
        )
      } else {
        const command = { storeId: store.id, amount: value, category: category || 'مصروف عام', note }
        await executeWithOperationIntent(
          { storeId: store.id, operationType: 'expense', payload: command },
          (idempotencyKey) => createExpense({ ...command, idempotencyKey }),
        )
      }
      setAmount('')
      setCategory('')
      setNote('')
      setPendingCashAction(null)
      setSuccess(withdrawal ? 'تم تسجيل السحب الشخصي' : 'تم تسجيل المصروف')
      const remainingIntents = (await listPendingOperationIntents(store.id)).filter((intent) => intent.operationType === 'expense' || intent.operationType === 'withdrawal')
      setPendingIntents(remainingIntents)
      if (remainingIntents.length > 0) setRecoveryRevision((value) => value + 1)
      await reload()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر حفظ العملية')
    } finally {
      cashActionLock.current = false
      setSavingAction(null)
    }
  }

  async function closeToday() {
    setError('')
    setSuccess('')
    if (cashActionLock.current || !dataReady || close || pendingCashAction) return
    if (adenDateKey() !== dayKey) { setError('بدأ يوم جديد؛ راجع الرصيد وأعد عدّ النقد قبل المطابقة.'); return }
    if (!actual.trim()) {
      setError('أدخل النقد الفعلي بعد العد، حتى لو كان صفراً')
      return
    }
    cashActionLock.current = true
    setSavingAction('close')
    try {
      const result = await closeDay(store.id, parseIntegerAmount(actual), closeNote, dayKey)
      setClose(result)
      setActual('')
      setCloseNote('')
      setSuccess(`تم إقفال اليوم؛ الفرق ${formatMoney(result.difference)}`)
      await reload()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر إقفال اليوم')
    } finally {
      cashActionLock.current = false
      setSavingAction(null)
    }
  }

  const displayedMovements = useMemo(() => movements.filter((movement) => store.activity === 'restaurant' || movementFilter === 'all' || movement.direction === movementFilter), [movements, movementFilter, store.activity])

  return (
    <main dir="rtl" className={`page-cash premium-finance-page mx-auto w-full max-w-6xl px-3 py-5 sm:px-5 md:px-8 ${store.activity !== 'restaurant' ? 'retail-layout-refined' : ''}`}>
      <PendingOperationIntents intents={pendingIntents} onDiscard={discardPending} onAcknowledge={acknowledgeCompleted} />
      <header data-market="cash" className="premium-page-header flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <FeatureTitle icon={Wallet} kind="collect" eyebrow="إدارة النقد اليومي" title="الصندوق">
          تابع الرصيد وسجّل المصروفات والسحوبات. تنتهي الفترة تلقائياً منتصف الليل بتوقيت اليمن؛ مطابقة النقد تبقى منفصلة.
        </FeatureTitle>
        <span role="status" className={dataReady && close ? 'inline-flex w-fit items-center gap-2 rounded-full bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-700 dark:bg-emerald-400/10 dark:text-emerald-300' : 'inline-flex w-fit items-center gap-2 rounded-full bg-notice-50 px-3 py-2 text-xs font-bold text-notice-800 dark:bg-notice-400/10 dark:text-notice-300'}>
          {dataReady && close ? <CheckCircle2 size={15} aria-hidden="true"/> : <Clock3 size={15} aria-hidden="true"/>}
          {closingStatus}
        </span>
      </header>

      <nav aria-label="إجراءات الصندوق" className="mt-3 grid grid-cols-2 gap-2">
        <button type="button" aria-controls="record-expense" className="ui-button ui-button-secondary" onClick={() => { const target = document.getElementById('record-expense'); target?.focus({ preventScroll: true }); target?.scrollIntoView({ block: 'start', behavior: 'instant' }) }}>مصروف أو سحب شخصي</button>
        <button type="button" className="ui-button ui-button-secondary" onClick={() => { const target = document.getElementById('close-day'); target?.focus({ preventScroll: true }); target?.scrollIntoView({ block: 'start', behavior: 'instant' }) }} aria-controls="close-day">انتقل إلى قسم الإقفال</button>
      </nav>
      {loading && <p role="status" className="mt-4 rounded-xl border border-[var(--ds-line)] bg-[var(--ds-surface)] p-3 text-sm text-[var(--ds-muted)]">جارٍ تحميل أرصدة الصندوق وحركاته...</p>}
      {loadError && <div role="alert" className="mt-4 flex flex-wrap items-center gap-3 rounded-xl border border-[var(--danger)] bg-[var(--ds-surface)] p-4">
        <AlertTriangle size={20} className="shrink-0 text-[var(--danger)]" aria-hidden="true" />
        <div className="min-w-0 flex-1"><p className="font-bold text-[var(--ds-ink)]">تعذر تحديث بيانات الصندوق</p><p className="mt-1 text-xs leading-6 text-[var(--ds-muted)]">لم يؤكد هذا الخطأ فشل أي عملية حفظ سابقة. أعد تحميل البيانات قبل المتابعة.</p></div>
        <button type="button" disabled={busy || loading} onClick={() => void reload()} className="ui-button ui-button-secondary text-sm">إعادة تحميل البيانات</button>
      </div>}
      <section aria-label="ملخص الصندوق" aria-busy={loading} className="cash-overview">
        <article className="balance-feature relative overflow-hidden rounded-3xl bg-gradient-to-br from-ds-brand-deep to-ds-hero-end p-5 text-white shadow-[0_16px_38px_rgba(22,50,79,.14)] sm:p-6">
          <div className="absolute -left-10 -top-16 h-44 w-44 rounded-full border border-white/10"/>
          <div className="relative">
            <div className="flex items-center gap-2 text-sm font-semibold text-white/75"><Wallet size={17}/> الرصيد الحالي في الصندوق</div>
            <p className="mt-5 break-words text-3xl font-black tracking-tight tabular-nums">{balanceLabel}</p>
            <p className="mt-2 text-xs text-white/65">{dataReady && !cash ? 'لا يوجد حساب صندوق مسجل بعد' : 'الرصيد وفق الحركات المسجلة'}</p>
          </div>
        </article>
        <article className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-ds-surface-soft">
          <div className="grid h-10 w-10 place-items-center rounded-xl bg-ds-surface-soft text-ds-ink dark:bg-white/5 dark:text-slate-200"><Banknote size={19}/></div>
          <p className="mt-4 text-xs font-semibold text-slate-500 dark:text-slate-400">الرصيد الافتتاحي</p>
          <p className="mt-2 break-words text-xl font-bold tabular-nums text-[var(--ds-ink)]">{openingLabel}</p>
        </article>
        <article className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-ds-surface-soft">
          <div className={dataReady && close ? 'grid h-10 w-10 place-items-center rounded-xl bg-emerald-50 text-emerald-700 dark:bg-emerald-400/10 dark:text-emerald-300' : 'grid h-10 w-10 place-items-center rounded-xl bg-notice-50 text-notice-700 dark:bg-notice-400/10 dark:text-notice-300'}>
            {dataReady && close ? <CheckCircle2 size={19} aria-hidden="true"/> : <Clock3 size={19} aria-hidden="true"/>}
          </div>
          <p className="mt-4 text-xs font-semibold text-slate-500 dark:text-slate-400">إقفال اليوم</p>
          <p className="mt-2 text-xl font-bold text-ds-ink dark:text-slate-100">{!dataReady ? '—' : close ? 'مكتمل' : 'بانتظار المطابقة'}</p>
        </article>
      </section>

      <section id="record-expense" tabIndex={-1} aria-labelledby="record-expense-title" style={{ scrollMarginTop: 'calc(var(--workspace-header-height, 68px) + 16px)' }} className="ui-surface mt-6 min-w-0 rounded-3xl p-4 sm:p-6">
        <div className="mb-5">
          <p className="text-xs font-bold text-[var(--ds-muted)]">إدخال حركة جديدة</p>
          <h2 id="record-expense-title" className="mt-1 text-lg font-bold text-[var(--ds-ink)]">تسجيل مصروف أو سحب شخصي</h2>
          <p className="mt-1 text-xs leading-6 text-[var(--ds-muted)]">سجّل مصروف المحل من الزر الرئيسي، أو اختر السحب الشخصي إذا كان المبلغ لا يخص مصروفات النشاط.</p>
        </div>
        {dataReady && close && !pendingCashAction && <p role="status" className="mb-3 rounded-xl bg-[var(--ds-surface-soft)] p-3 text-sm text-[var(--ds-muted)]">اليوم مقفل؛ لا يمكن إضافة حركة جديدة لهذا اليوم.</p>}
        {pendingCashAction && <p role="status" className="mb-3 rounded-xl border border-[var(--warning)] bg-[var(--ds-surface)] p-3 text-sm text-[var(--ds-ink)]">عملية معلقة: {pendingCashAction === 'expense' ? 'مصروف' : 'سحب شخصي'}. راجع المسودة قبل إعادة المحاولة.</p>}
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.2fr)]">
          <label className="text-xs font-semibold text-[var(--ds-ink)]">المبلغ · ر.ي
            <input inputMode="numeric" className="ui-field mt-2 text-sm" placeholder="أدخل المبلغ" value={amount} disabled={busy || !dataReady} onChange={(event) => setAmount(event.target.value)} />
          </label>
          <label className="text-xs font-semibold text-[var(--ds-ink)]">تصنيف المصروف
            <input className="ui-field mt-2 text-sm" placeholder="مثلاً: كهرباء أو نقل" value={category} disabled={busy || !dataReady || pendingCashAction === 'withdrawal'} onChange={(event) => setCategory(event.target.value)} />
          </label>
          <label className="text-xs font-semibold text-[var(--ds-ink)]">ملاحظة (اختياري)
            <input className="ui-field mt-2 text-sm" placeholder="تفاصيل إضافية" value={note} disabled={busy || !dataReady} onChange={(event) => setNote(event.target.value)} />
          </label>
          <div className="grid grid-cols-1 gap-2 sm:col-span-2 sm:grid-cols-2 xl:col-span-3">
            <button type="button" disabled={busy || !dataReady || (Boolean(close) && !pendingCashAction) || pendingCashAction === 'withdrawal'} aria-busy={savingAction === 'expense'} className="ui-button ui-button-primary" onClick={() => void addExpense(false)}>{savingAction === 'expense' && <span className="ui-button-spinner" aria-hidden="true" />}{savingAction === 'expense' ? 'جارٍ الحفظ...' : 'تسجيل مصروف'}</button>
            <button type="button" disabled={busy || !dataReady || (Boolean(close) && !pendingCashAction) || pendingCashAction === 'expense'} aria-busy={savingAction === 'withdrawal'} className="ui-button ui-button-danger" onClick={() => void addExpense(true)}>{savingAction === 'withdrawal' && <span className="ui-button-spinner" aria-hidden="true" />}{savingAction === 'withdrawal' ? 'جارٍ الحفظ...' : 'سحب شخصي'}</button>
          </div>
        </div>
      </section>

      <section id="close-day" tabIndex={-1} style={{ scrollMarginTop: 'calc(var(--workspace-header-height, 68px) + 16px)' }} className="ui-surface mt-5 min-w-0 rounded-3xl p-4 sm:p-6" aria-labelledby="cash-close-title">
        <div className="flex items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-ds-action-soft text-ds-action dark:bg-emerald-400/10"><CheckCircle2 size={19}/></span>
          <div><h2 id="cash-close-title" className="font-bold text-[var(--ds-ink)]">مطابقة وإقفال اليوم</h2><p className="mt-1 text-xs leading-6 text-slate-500 dark:text-slate-400">قارن الرصيد المتوقع بالنقد الموجود فعلياً في الصندوق.</p></div>
        </div>
        {!dataReady ? <p className="mt-4 text-sm text-[var(--ds-muted)]">تظهر تفاصيل الإقفال بعد تحميل البيانات.</p> : close ? (
          <div className="mt-5 grid gap-3 sm:grid-cols-3">
            {[['الرصيد المتوقع', close.expectedCash], ['الرصيد الفعلي', close.actualCash], ['الفرق', close.difference]].map(([label, value]) => (
              <div key={String(label)} className="rounded-2xl bg-slate-50 p-4 dark:bg-white/5"><p className="text-xs text-slate-500 dark:text-slate-400">{label}</p><p className="mt-2 font-bold tabular-nums text-ds-ink dark:text-slate-100">{formatMoney(Number(value))}</p></div>
            ))}
          </div>
        ) : (
          <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-[1fr_1.3fr_auto]">
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">النقد الفعلي الموجود · ر.ي
              <input inputMode="numeric" className="ui-field mt-2 text-sm" placeholder="عدّ النقد وأدخل المبلغ" value={actual} disabled={busy || !dataReady || Boolean(pendingCashAction)} onChange={(event) => setActual(event.target.value)} />
            </label>
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">ملاحظة الإقفال
              <input className="ui-field mt-2 text-sm" placeholder="ملاحظة اختيارية" value={closeNote} disabled={busy || !dataReady || Boolean(pendingCashAction)} onChange={(event) => setCloseNote(event.target.value)} />
            </label>
            <button type="button" disabled={busy || !dataReady || Boolean(pendingCashAction)} aria-busy={savingAction === 'close'} className="ui-button ui-button-primary self-end " onClick={closeToday}>{savingAction === 'close' && <span className="ui-button-spinner" aria-hidden="true" />}{savingAction === 'close' ? 'جارٍ إقفال اليوم...' : 'مطابقة وإقفال اليوم'}</button>
          </div>
        )}
      </section>

      {error && <p className="mt-4 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm leading-7 text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-200" role="alert">{error}</p>}
      {success && <p className="mt-4 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm leading-7 text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-200" role="status">{success}</p>}

      <section className="mt-7">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div><h2 className="font-bold text-ds-ink dark:text-slate-100">حركات الصندوق</h2><p className="mt-1 text-xs text-slate-500 dark:text-slate-400">سجل واضح لكل مبلغ دخل أو خرج</p></div>
          <div className="flex items-center gap-2"><span className="rounded-full bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-600 dark:bg-white/5 dark:text-slate-300">{dataReady ? `${displayedMovements.length} حركة` : '—'}</span><button type="button" disabled={busy || loading} onClick={() => void reload()} className="ui-button ui-button-secondary text-xs">تحديث الحركات</button></div>
        </div>
        {dataReady && store.activity !== 'restaurant' && movements.length > 0 && (
          <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="تصفية حركات الصندوق">
            {([{ id: 'all', label: 'كل الحركات' }, { id: 'in', label: 'الأموال الداخلة' }, { id: 'out', label: 'الأموال الخارجة' }] as const).map((item) => <button key={item.id} type="button" aria-pressed={movementFilter === item.id} onClick={() => setMovementFilter(item.id)} className={`ui-button ${movementFilter === item.id ? 'ui-button-primary' : 'ui-button-secondary'}`}>{item.label}</button>)}
          </div>
        )}
        {!dataReady ? <p className="rounded-xl border border-[var(--ds-line)] p-4 text-sm text-[var(--ds-muted)]">سجل الحركات غير متاح حتى يكتمل تحميل البيانات.</p> : movements.length > 0 && displayedMovements.length === 0 ? <p role="status" className="rounded-xl border border-dashed p-4 text-sm text-slate-500">لا توجد حركات مطابقة.</p> : movements.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-slate-300 bg-white p-7 text-center text-sm leading-7 text-slate-500 dark:border-slate-700 dark:bg-ds-surface-soft">لم تُسجل حركات بعد. ستظهر هنا المبيعات النقدية والمشتريات والمصروفات والتسديدات والسحوبات.</p>
        ) : (
          <div className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-ds-surface-soft">
            <PagedItems key={JSON.stringify([store.id,dayKey,movementFilter])} items={displayedMovements}>{(movement, index) => (
              <article key={movement.id} className={`cash-entry flex items-center justify-between gap-3 px-4 py-4 sm:px-5 ${index ? 'border-t border-slate-100 dark:border-slate-700' : ''}`}>
                <div className="flex min-w-0 items-center gap-3">
                  <span className={movement.direction === 'in' ? 'grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-700 dark:bg-emerald-400/10 dark:text-emerald-300' : 'grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-rose-50 text-rose-700 dark:bg-rose-400/10 dark:text-rose-300'}>
                    {movement.direction === 'in' ? <ArrowDownLeft size={18}/> : <ArrowUpLeft size={18}/>}
                  </span>
                  <div className="min-w-0"><p className="break-words text-sm font-semibold text-[var(--ds-ink)]">{movement.description}</p><p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{movement.dateKey} · {cashMovementLabel(movement.type)}</p></div>
                </div>
                <p className={movement.direction === 'in' ? 'shrink-0 text-sm font-bold tabular-nums text-emerald-700 dark:text-emerald-300' : 'shrink-0 text-sm font-bold tabular-nums text-rose-700 dark:text-rose-300'}>{movement.direction === 'in' ? '+' : '−'}{formatMoney(movement.amount)}</p>
              </article>
            )}</PagedItems>
          </div>
        )}
      </section>

      {dataReady && expenses.length > 0 && (
        <section className="mt-7">
          <div className="mb-3"><h2 className="font-bold text-ds-ink dark:text-slate-100">المصروفات المسجلة</h2><p className="mt-1 text-xs text-slate-500 dark:text-slate-400">تفاصيل المصروفات التي أُدخلت للمحل</p></div>
          <div className="grid gap-2 sm:grid-cols-2">
            <PagedItems key={JSON.stringify([store.id,dayKey])} items={expenses}>{expense => (
              <article key={expense.id} className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-ds-surface-soft"><span className="text-sm font-semibold text-slate-700 dark:text-slate-200">{expense.category}</span><strong className="shrink-0 tabular-nums text-slate-900 dark:text-slate-100">{formatMoney(expense.amount)}</strong></article>
            )}</PagedItems>
          </div>
        </section>
      )}
    </main>
  )
}
