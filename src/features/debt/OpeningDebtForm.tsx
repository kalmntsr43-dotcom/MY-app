import { useEffect, useRef, useState, type MutableRefObject } from 'react'
import { PlusCircle, Wallet } from 'lucide-react'
import { adenDateKey } from '../../domain/ledger'
import { formatMoney, parseIntegerAmount, sumSafeIntegers } from '../../domain/money'
import { createOpeningDebt, type OpeningDebtCommand } from '../../domain/openingDebt'
import { acknowledgeCompletedOperationIntent, discardPendingOperationIntent, executeWithOperationIntent, listPendingOperationIntents } from '../../data/operationIntents'
import type { OperationIntentRecord } from '../../data/db'
import type { Customer, Supplier, Store } from '../../domain/types'
import { PendingOperationIntents } from '../../components/PendingOperationIntents'

interface Props {
  store: Store
  customers: Customer[]
  suppliers: Supplier[]
  target: { partyType: 'customer' | 'supplier'; partyId: string; revision: number } | null
  busy: boolean
  actionLock: MutableRefObject<boolean>
  onSaving: (saving: boolean) => void
  onSaved: () => Promise<void>
}

export function OpeningDebtForm({ store, customers, suppliers, target, busy, actionLock, onSaving, onSaved }: Props) {
  const [partyType, setPartyType] = useState<'customer' | 'supplier'>('customer')
  const [partyId, setPartyId] = useState('')
  const [amount, setAmount] = useState('')
  const [pending, setPending] = useState<OperationIntentRecord[]>([])
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [revision, setRevision] = useState(0)
  const appliedTarget = useRef<number | undefined>(undefined)
  const unresolved = pending.find(intent => intent.executionState !== 'completed')
  const blocked = !ready || busy || Boolean(unresolved)
  const parties = partyType === 'customer' ? customers : suppliers
  const party = parties.find(row => row.id === partyId)
  let nextBalance: number | undefined
  try {
    const value = parseIntegerAmount(amount)
    if (party && value > 0) nextBalance = sumSafeIntegers([party.balance, value])
  } catch { /* Invalid entries have no preview. */ }

  useEffect(() => {
    let active = true
    setReady(false)
    void listPendingOperationIntents(store.id, 'opening-debt').then(rows => {
      if (!active) return
      setPending(rows)
      const latest = rows.find(row => row.executionState !== 'completed')
      if (latest) {
        const command = latest.payload as OpeningDebtCommand
        setPartyType(command.partyType); setPartyId(command.partyId); setAmount(String(command.amount))
      }
      setReady(true)
    }).catch(() => { if (active) setError('تعذر التحقق من المسودات؛ أعد المحاولة قبل التسجيل') })
    return () => { active = false }
  }, [store.id, revision])

  useEffect(() => {
    if (!target || blocked || appliedTarget.current === target.revision) return
    appliedTarget.current = target.revision
    setPartyType(target.partyType); setPartyId(target.partyId); setAmount(''); setError(''); setSuccess('')
  }, [target, blocked]) // Apply each explicit selection at most once.

  async function refreshPending() {
    setReady(false)
    try {
      setPending(await listPendingOperationIntents(store.id, 'opening-debt'))
      setRevision(value => value + 1)
    } catch { setError('تعذر تحديث المسودات. أعد تحميلها قبل متابعة التسجيل.') }
  }

  async function save() {
    if (actionLock.current || !ready || (store.role !== 'owner' && store.role !== 'manager')) return
    setError(''); setSuccess('')
    let command: OpeningDebtCommand
    if (unresolved) command = unresolved.payload as OpeningDebtCommand
    else {
      if (!party || nextBalance === undefined) return
      command = { storeId: store.id, partyType, partyId, amount: parseIntegerAmount(amount), dateKey: adenDateKey() }
    }
    if (command.storeId !== store.id) { setError('المسودة لا تنتمي لهذا المحل'); return }
    actionLock.current = true
    onSaving(true)
    try {
      const latestRows = await listPendingOperationIntents(store.id, 'opening-debt')
      const latest = latestRows.find(intent => intent.executionState !== 'completed')
      if (latest?.id !== unresolved?.id) throw new Error('تغيرت حالة المسودات؛ راجع العملية الأصلية قبل المتابعة')
      const debt = await executeWithOperationIntent({ storeId: store.id, operationType: 'opening-debt', payload: command }, key => createOpeningDebt({ ...command, idempotencyKey: key }))
      setAmount('')
      setSuccess('تم تسجيل الدين السابق: ' + formatMoney(debt.originalAmount) + ' · حُفظ محلياً وتنتظر المزامنة حسب حالة الاتصال.')
      await onSaved().catch(() => setError('تم الحفظ، لكن تعذر تحديث قائمة الحسابات. أعد فتح الشاشة.'))
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'تعذر تسجيل الدين السابق') }
    finally {
      await refreshPending()
      actionLock.current = false
      onSaving(false)
    }
  }

  return <section id="opening-debt" tabIndex={-1} aria-labelledby="opening-debt-title" style={{ scrollMarginTop: 'calc(var(--workspace-header-height, 68px) + 16px)' }} className="ui-surface mt-5 rounded-3xl p-4 sm:p-6">
    <div className="flex items-start gap-3">
      <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-teal-100 text-teal-800 dark:bg-teal-900/40 dark:text-teal-200"><PlusCircle size={25} aria-hidden="true" /></span>
      <div><h2 id="opening-debt-title" className="text-lg font-black text-[var(--ds-ink)]">إضافة دين سابق / نقل من الدفتر</h2>
      <p className="mt-1 text-sm leading-6 text-[var(--ds-muted)]">سجّل المبلغ المتبقي من حساب قديم دون فاتورة بيع أو شراء. لا يتغير الصندوق أو المخزون أو أرباح المبيعات.</p></div>
    </div>
    <PendingOperationIntents intents={pending} onDiscard={async intent => { if (actionLock.current) throw new Error('توجد عملية قيد الحفظ'); await discardPendingOperationIntent(intent.id); setAmount(''); await refreshPending() }} onAcknowledge={async intent => { if (actionLock.current) throw new Error('توجد عملية قيد الحفظ'); await acknowledgeCompletedOperationIntent(intent.id); await refreshPending() }} />
    {!ready && <button type="button" disabled={busy} onClick={() => setRevision(value => value + 1)} className="ui-button ui-button-secondary mt-3">إعادة تحميل المسودات</button>}
    {unresolved && <p role="status" className="mt-3 text-sm text-[var(--ds-muted)]">توجد مسودة غير مؤكدة. أعد المحاولة بالبيانات الأصلية أو احذفها بعد التحقق.</p>}
    <div className="mt-4 grid gap-3 sm:grid-cols-3">
      <label className="text-sm font-bold">نوع الحساب<select className="ui-field mt-1" value={partyType} disabled={blocked} onChange={e => { setPartyType(e.target.value === 'supplier' ? 'supplier' : 'customer'); setPartyId(''); setAmount(''); setSuccess(''); setError('') }}><option value="customer">دين على عميل</option><option value="supplier">دين علينا لمورد</option></select></label>
      <label className="text-sm font-bold">الحساب<select className="ui-field mt-1" value={partyId} disabled={blocked} onChange={e => { setPartyId(e.target.value); setAmount(''); setSuccess(''); setError('') }}><option value="">اختر الحساب</option>{parties.map(row => <option key={row.id} value={row.id}>{row.name} · {formatMoney(row.balance)}</option>)}</select></label>
      <label className="text-sm font-bold">مبلغ الدين السابق · ر.ي<input inputMode="numeric" className="ui-field mt-1" value={amount} disabled={blocked} onChange={e => setAmount(e.target.value)} placeholder="مثلاً 10000" /></label>
    </div>
    <div className="mt-4 grid gap-3 rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-surface-soft)] p-3 sm:grid-cols-2" aria-live="polite">
      <div><p className="text-xs text-[var(--ds-muted)]">الرصيد الحالي</p><strong className="break-words tabular-nums">{party ? formatMoney(party.balance) : '—'}</strong></div>
      <div><p className="text-xs text-[var(--ds-muted)]">الرصيد المتوقع بعد الإضافة</p><strong className="break-words tabular-nums">{!unresolved && nextBalance !== undefined ? formatMoney(nextBalance) : '—'}</strong></div>
    </div>
    <p className="mt-2 text-xs leading-6 text-[var(--ds-muted)]">تأكد من أن المبلغ لم يُسجل سابقاً. تاريخ القيد هو يوم التسجيل، وليس تاريخ البيع القديم.</p>
    <button type="button" className="ui-button ui-button-primary mt-3 w-full" disabled={!ready || busy || (!unresolved && nextBalance === undefined)} onClick={() => void save()}><Wallet size={18} aria-hidden="true" />{busy ? 'انتظر اكتمال الحفظ' : unresolved ? 'إعادة محاولة الدين المحفوظ' : 'حفظ الدين السابق'}</button>
    {error && <p role="alert" className="mt-3 text-sm font-bold text-red-700 dark:text-red-200">{error}</p>}
    {success && <p role="status" className="mt-3 text-sm font-bold text-emerald-700 dark:text-emerald-200">{success}</p>}
  </section>
}
