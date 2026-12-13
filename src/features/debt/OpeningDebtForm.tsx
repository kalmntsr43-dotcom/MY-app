import { useScopedFlag } from '../../components/useScopedFlag'
import { useEffect, useRef, useState } from 'react'
import './debt.css'
import { PlusCircle, Wallet, X } from 'lucide-react'
import { adenDateKey } from '../../domain/ledger'
import { formatMoney, parseIntegerAmount, sumSafeIntegers } from '../../domain/money'
import { createOpeningDebt, type OpeningDebtCommand } from '../../domain/openingDebt'
import { DEBT_NOTE_MAX_LENGTH, normalizeDebtNote } from '../../domain/debtNote'
import { createCustomer, createSupplier } from '../../domain/contacts'
import { acknowledgeCompletedOperationIntent, discardPendingOperationIntent, executeWithOperationIntent, listPendingOperationIntents } from '../../data/operationIntents'
import type { OperationIntentRecord } from '../../data/db'
import type { Customer, Supplier, Store } from '../../domain/types'
import { PendingOperationIntents } from '../../components/PendingOperationIntents'

interface Props {
  store: Store
  customers: Customer[]
  suppliers: Supplier[]
  target: { partyType: 'customer' | 'supplier'; partyId: string; revision: number } | null
  open: boolean
  onOpen: () => void
  onDismiss: (destination?: string) => void
  busy: boolean
  isActionLocked: () => boolean
  tryBeginAction: () => boolean
  endAction: () => void
  onSaved: () => Promise<void>
}

export function OpeningDebtForm({ store, customers, suppliers, target, open, onOpen, onDismiss, busy, isActionLocked, tryBeginAction, endAction, onSaved }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [partyType, setPartyType] = useState<'customer' | 'supplier'>('customer')
  const [partyId, setPartyId] = useState('')
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [creatingPerson, setCreatingPerson] = useState(false)
  const [personName, setPersonName] = useState('')
  const [personPhone, setPersonPhone] = useState('')
  const [createdPerson, setCreatedPerson] = useState<{ type: 'customer' | 'supplier'; row: Customer | Supplier } | null>(null)
  const [pending, setPending] = useState<OperationIntentRecord[]>([])
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [revision, setRevision] = useState(0)
  const [ready, setReady] = useScopedFlag(JSON.stringify([store.id, revision]))
  const appliedTarget = useRef<number | undefined>(undefined)
  const unresolved = pending.find(intent => intent.executionState !== 'completed')
  const blocked = !ready || busy || Boolean(unresolved)
  const existingParties = partyType === 'customer' ? customers : suppliers
  const parties = createdPerson?.type === partyType && createdPerson.row.storeId === store.id && !existingParties.some(row => row.id === createdPerson.row.id) ? [...existingParties, createdPerson.row] : existingParties
  const party = parties.find(row => row.id === partyId)
  let nextBalance: number | undefined
  try {
    const value = parseIntegerAmount(amount)
    if (party && value > 0) nextBalance = sumSafeIntegers([party.balance, value])
  } catch { /* Invalid entries have no preview. */ }

  useEffect(() => {
    let active = true
    void listPendingOperationIntents(store.id, 'opening-debt').then(rows => {
      if (!active) return
      setPending(rows)
      const latest = rows.find(row => row.executionState !== 'completed')
      if (latest) {
        const command = latest.payload as OpeningDebtCommand
        setPartyType(command.partyType); setPartyId(command.partyId); setAmount(String(command.amount)); setNote(command.note ?? '')
      }
      setReady(true)
    }).catch(() => { if (active) setError('تعذر التحقق من المسودات؛ أعد المحاولة قبل التسجيل') })
    return () => { active = false }
  }, [store.id, revision, setReady])

  useEffect(() => {
    if (!target) { appliedTarget.current = undefined; return }
    if (blocked || appliedTarget.current === target.revision) return
    appliedTarget.current = target.revision
    setPartyType(target.partyType); setPartyId(target.partyId); setAmount(''); setNote(''); setError(''); setSuccess('')
  }, [target, blocked]) // Apply each explicit selection at most once.

  useEffect(() => {
    const element = dialog.current
    if (!open || !element) return
    element.showModal()
    return () => element.close()
  }, [open])

  function dismiss(destination?: string) {
    if (isActionLocked()) return
    if (!unresolved) {
      setPartyId(''); setAmount(''); setNote(''); setSuccess(''); setError('')
    }
    setCreatingPerson(false); setPersonName(''); setPersonPhone(''); setCreatedPerson(null)
    onDismiss(destination)
  }

  async function refreshPending() {
    setReady(false)
    try {
      setPending(await listPendingOperationIntents(store.id, 'opening-debt'))
      setRevision(value => value + 1)
    } catch { setError('تعذر تحديث المسودات. أعد تحميلها قبل متابعة التسجيل.') }
  }

  async function addPerson() {
    if (isActionLocked() || blocked || (store.role !== 'owner' && store.role !== 'manager')) return
    const name = personName.trim()
    if (!name) { setError('اكتب اسم الشخص'); return }
    if (parties.some(row => row.name.trim().toLocaleLowerCase() === name.toLocaleLowerCase())) {
      setError('يوجد حساب بهذا الاسم؛ اختره من القائمة، أو اكتب اسماً مميزاً للشخص الآخر.')
      return
    }
    if (!tryBeginAction()) return
    setError('')
    try {
      const row = partyType === 'customer'
        ? await createCustomer({ storeId: store.id, name, phone: personPhone })
        : await createSupplier({ storeId: store.id, name, phone: personPhone })
      setCreatedPerson({ type: partyType, row })
      setPartyId(row.id); setCreatingPerson(false); setPersonName(''); setPersonPhone('')
      await onSaved().catch(() => setError('تم حفظ الشخص؛ تعذر تحديث القائمة.'))
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر حفظ الشخص')
    } finally {
      endAction()
    }
  }

  async function save() {
    if (isActionLocked() || !ready || creatingPerson || (store.role !== 'owner' && store.role !== 'manager')) return
    setError(''); setSuccess('')
    let command: OpeningDebtCommand
    if (unresolved) command = unresolved.payload as OpeningDebtCommand
    else {
      if (!party || nextBalance === undefined) return
      try {
        const normalized = normalizeDebtNote(note)
        command = { storeId: store.id, partyType, partyId, amount: parseIntegerAmount(amount), dateKey: adenDateKey(), ...(normalized ? { note: normalized } : {}) }
      } catch (caught) { setError(caught instanceof Error ? caught.message : 'ملاحظة غير صالحة'); return }
    }
    if (command.storeId !== store.id) { setError('المسودة لا تنتمي لهذا المحل'); return }
    if (!tryBeginAction()) return
    try {
      const latestRows = await listPendingOperationIntents(store.id, 'opening-debt')
      const latest = latestRows.find(intent => intent.executionState !== 'completed')
      if (latest?.id !== unresolved?.id) throw new Error('تغيرت حالة المسودات؛ راجع العملية الأصلية قبل المتابعة')
      const debt = await executeWithOperationIntent({ storeId: store.id, operationType: 'opening-debt', payload: command }, key => createOpeningDebt({ ...command, idempotencyKey: key }), { requireOriginalPending: true })
      setAmount(''); setNote('')
      setSuccess('تم تسجيل الدين بمبلغ ' + formatMoney(debt.originalAmount) + ' · حُفظ محلياً وتنتظر المزامنة حسب حالة الاتصال.')
      await onSaved().catch(() => setError('تم الحفظ، لكن تعذر تحديث قائمة الحسابات. أعد فتح الشاشة.'))
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'تعذر تسجيل الدين') }
    finally {
      await refreshPending()
      endAction()
    }
  }

  return <>
    {!open && (pending.length > 0 || error) &&
      <button type="button" className="ui-button ui-button-secondary mt-3 w-full" onClick={onOpen} aria-haspopup="dialog">
        {error || 'مراجعة عمليات إضافة الدين المحفوظة'}
      </button>}
    <dialog ref={dialog} id="opening-debt" className="debt-dialog ui-dialog" aria-labelledby="opening-debt-title"
      aria-describedby="debt-help" onCancel={event => { event.preventDefault(); dismiss() }}>
      <div className="debt-dialog-head">
        <span className="ui-depth-icon" data-kind="credit" aria-hidden="true"><PlusCircle /></span>
        <h2 id="opening-debt-title">إضافة دين مستقل</h2>
        <button type="button" className="debt-dismiss" aria-label="إغلاق" onClick={() => dismiss()}><X aria-hidden="true" /></button>
      </div>
      <p id="debt-help">سجّل رصيداً مستحقاً بلا فاتورة (إثبات رصيد فقط). لا تسجّل هنا قرضاً نقدياً أو بيعاً أو شراءً؛ لا يتغيّر الصندوق أو المخزون أو ربح المبيعات.</p>
      <PendingOperationIntents intents={pending} onDiscard={async intent => { if (isActionLocked()) throw new Error('توجد عملية قيد الحفظ'); await discardPendingOperationIntent(intent.id); setAmount(''); setNote(''); await refreshPending() }} onAcknowledge={async intent => { if (isActionLocked()) throw new Error('توجد عملية قيد الحفظ'); await acknowledgeCompletedOperationIntent(intent.id); await refreshPending() }} />
    {!ready && <button type="button" disabled={busy} onClick={() => setRevision(value => value + 1)} className="ui-button ui-button-secondary mt-3">إعادة تحميل المسودات</button>}
    {unresolved && <p role="status" className="mt-3 text-sm text-[var(--ds-muted)]">توجد مسودة غير مؤكدة. أعد المحاولة بالبيانات الأصلية أو احذفها بعد التحقق.</p>}
      <div className="debt-fields">
        <label>نوع الدين
          <select className="ui-field" value={partyType} disabled={blocked} onChange={e => {
            setPartyType(e.target.value === 'supplier' ? 'supplier' : 'customer')
            setPartyId(''); setAmount(''); setNote(''); setSuccess(''); setError(''); setCreatingPerson(false); setPersonName(''); setPersonPhone('')
          }}>
            <option value="customer">لي عنده · حساب مدين</option>
            <option value="supplier">له عندي · حساب دائن</option>
          </select>
        </label>
        <label>اسم الشخص
          <select className="ui-field" value={partyId} disabled={blocked} onChange={e => {
            setPartyId(e.target.value); setAmount(''); setNote(''); setSuccess(''); setError('')
          }}>
            <option value="">اختر اسم الشخص</option>
            {parties.map(row => <option key={row.id} value={row.id}>{row.name} · {formatMoney(row.balance)}</option>)}
          </select>
        </label>
        <p className="text-xs text-[var(--ds-muted)]">يُحفظ الشخص مستقلاً برصيد صفر، حتى لو ألغيت تسجيل الدين. يُحفظ في دليل {partyType === 'customer' ? 'العملاء (حساب مدين)' : 'الموردين (حساب دائن)'}، ولو لم تكن بينكما فاتورة.</p>
        {!creatingPerson && <button className="debt-add-contact" type="button" disabled={blocked} onClick={() => { setCreatingPerson(true); setError('') }}>تسجيل شخص جديد</button>}
        {creatingPerson && <div className="ui-surface space-y-3 p-3">
          <label>اسم الشخص الجديد<input className="ui-field" value={personName} disabled={blocked} onChange={event => setPersonName(event.target.value)} /></label>
          <label>الهاتف (اختياري)<input className="ui-field" type="tel" value={personPhone} disabled={blocked} onChange={event => setPersonPhone(event.target.value)} /></label>
          <div className="flex flex-wrap gap-2"><button className="ui-button ui-button-primary" type="button" disabled={blocked || !personName.trim()} onClick={() => void addPerson()}>حفظ واختيار الشخص</button>
          <button className="ui-button ui-button-secondary" type="button" disabled={busy} onClick={() => { setCreatingPerson(false); setPersonName(''); setPersonPhone('') }}>إلغاء إضافة الشخص</button></div>
        </div>}
        <label>المبلغ · ر.ي
          <input className="ui-field" inputMode="numeric" value={amount} disabled={blocked} placeholder="مثلاً 10000"
            onChange={e => { setAmount(e.target.value); setSuccess(''); setError('') }} />
        </label>
        <label>ملاحظة الدين (اختيارية)
          <textarea className="ui-field" value={note} maxLength={DEBT_NOTE_MAX_LENGTH} disabled={blocked} onChange={event => { setNote(event.target.value); setError(''); setSuccess('') }} />
        </label>
      </div>
      <div className="debt-preview" aria-live="polite">
        <div>الرصيد الحالي<strong><bdi>{party ? formatMoney(party.balance) : '—'}</bdi></strong></div>
        <div>بعد الإضافة<strong><bdi>{!unresolved && nextBalance !== undefined ? formatMoney(nextBalance) : '—'}</bdi></strong></div>
      </div>
      <p>تاريخ القيد <bdi>{unresolved ? (unresolved.payload as OpeningDebtCommand).dateKey : adenDateKey()}</bdi>. تأكد من أن الدين لم يُسجّل سابقًا.</p>
      {error && <p role="alert">{error}</p>}
      {success && <p role="status">{success}</p>}
      <div className="debt-dialog-actions">
        <button type="button" className="ui-button ui-button-primary" disabled={!ready || busy || creatingPerson || (!unresolved && nextBalance === undefined)}
          onClick={() => void save()}><Wallet size={18} aria-hidden="true" />
          {busy ? 'انتظر اكتمال العملية' : unresolved ? 'إعادة محاولة الدين المحفوظ' : 'حفظ الدين'}
        </button>
        <button type="button" className="ui-button ui-button-secondary" onClick={() => dismiss()}>{success ? 'تم' : 'إلغاء'}</button>
      </div>
    </dialog>
  </>
}
