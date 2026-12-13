import { useScopedFlag } from '../../components/useScopedFlag'
import { debtSourceLabel, debtStatementLabel } from '../../domain/debtPresentation'
import { useLocation, useNavigate } from 'react-router-dom'
import { HandCoins, Plus, UserPlus, Truck } from 'lucide-react'
import { FeatureTitle } from '../../components/ui'
import { useOperationTarget } from '../../components/useOperationTarget'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { db } from '../../data/db'
import { canManageSuppliers } from '../../domain/workspacePermissions'
import { acknowledgeCompletedOperationIntent, discardPendingOperationIntent, executeWithOperationIntent, listPendingOperationIntents } from '../../data/operationIntents'
import type { OperationIntentRecord } from '../../data/db'
import { PendingOperationIntents } from '../../components/PendingOperationIntents'
import { createCustomer, createSupplier } from '../../domain/contacts'
import { OpeningDebtForm } from './OpeningDebtForm'
import { createPayment } from '../../domain/operations'
import { formatMoney, parseIntegerAmount, sumSafeIntegers } from '../../domain/money'
import { buildSupplierStatement } from '../../domain/supplierStatement'
import type { CashMovement, StockMovement, Customer, Debt, Payment, PaymentAllocation, Purchase, PurchaseReturn, Store, Supplier } from '../../domain/types'
import { normalizeYemenPhone } from '../../domain/phone'
import { buildDebtReminderMessage, getDebtReminderTemplate } from '../../domain/debtReminderTemplate'
import { createArabicPdf, sharePdfViaSystem, sharePdfViaWhatsApp } from '../../domain/pdfShare'
import { buildA4StatementPrintCss } from '../../domain/printPreferences'

function escapeHtml(value: string): string {
  const replacements: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }
  return value.replace(/[&<>"']/g, (character) => replacements[character] ?? character)
}

interface Props { store: Store }

export function DebtScreen({ store }: Props) {
  useOperationTarget('collect-payment')
  useOperationTarget('new-customer')
  useOperationTarget('new-supplier')
  const location = useLocation()
  const navigate = useNavigate()
  const debtOpen = location.hash === '#opening-debt'
  const supplierAccess=canManageSuppliers(store.role)
  const [customers, setCustomers] = useState<Customer[]>([])
  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  const [debts, setDebts] = useState<Debt[]>([])
  const [payments, setPayments] = useState<Payment[]>([])
  const [paymentAllocations, setPaymentAllocations] = useState<PaymentAllocation[]>([])
  const [purchases, setPurchases] = useState<Purchase[]>([])
  const [purchaseReturns, setPurchaseReturns] = useState<PurchaseReturn[]>([])
  const [cashMovements, setCashMovements] = useState<CashMovement[]>([])
  const [stockMovements, setStockMovements] = useState<StockMovement[]>([])
  const [supplierName, setSupplierName] = useState('')
  const [supplierPhone, setSupplierPhone] = useState('')
  const [partyType, setPartyType] = useState<'customer' | 'supplier'>('customer')
  const [partyId, setPartyId] = useState('')
  const [amount, setAmount] = useState('')
  const [paymentChannel, setPaymentChannel] = useState('نقد كاش')
  const [paymentNote, setPaymentNote] = useState('')
  const [customerName, setCustomerName] = useState('')
  const [customerQuery, setCustomerQuery] = useState('')
  const [outstandingOnly, setOutstandingOnly] = useState(false)
  const [customerPhone, setCustomerPhone] = useState('')
  const [creditLimit, setCreditLimit] = useState('0')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const actionLock = useRef(false)
  const [savingAction, setSavingAction] = useState<'customer' | 'supplier' | 'payment' | 'opening-debt' | null>(null)
  const [openingTarget, setOpeningTarget] = useState<{ partyType: 'customer' | 'supplier'; partyId: string; revision: number } | null>(null)
  const [pendingIntents, setPendingIntents] = useState<OperationIntentRecord[]>([])
  const [recoveryRevision, setRecoveryRevision] = useState(0)
  const recoveryScope = JSON.stringify([store.id, recoveryRevision, supplierAccess])
  const [recoveryReady, setRecoveryReady] = useScopedFlag(recoveryScope)
  const [loading, setLoading] = useScopedFlag(JSON.stringify([store.id, supplierAccess]), true)
  const [loadError, setLoadError] = useState('')
  const loadRevision = useRef(0)
  const dataReady = !loading && !loadError

  const read = useCallback(async () => {
    const revision = ++loadRevision.current
    try {
    if(!supplierAccess) {
      const [customerRows,debtRows]=await db.transaction('r',[db.customers,db.debts],async()=>Promise.all([
        db.customers.where('storeId').equals(store.id).toArray(),
        db.debts.where('storeId').equals(store.id).filter(row=>row.partyType==='customer').toArray(),
      ]))
      if (revision !== loadRevision.current) return
      setLoadError('')
      setCustomers(customerRows);setDebts(debtRows);setSuppliers([]);setPayments([]);setPaymentAllocations([]);setPurchases([]);setPurchaseReturns([]);setCashMovements([]);setStockMovements([])
      return
    }
    const rows = await db.transaction('r', [db.customers, db.suppliers, db.debts, db.payments, db.paymentAllocations, db.purchases, db.purchaseReturns, db.cashMovements, db.stockMovements], async () => Promise.all([
      db.customers.where('storeId').equals(store.id).toArray(),
      db.suppliers.where('storeId').equals(store.id).toArray(),
      db.debts.where('storeId').equals(store.id).toArray(),
      db.payments.where('storeId').equals(store.id).toArray(),
      db.paymentAllocations.where('storeId').equals(store.id).toArray(),
      db.purchases.where('storeId').equals(store.id).toArray(),
      db.purchaseReturns.where('storeId').equals(store.id).toArray(),
      db.cashMovements.where('storeId').equals(store.id).toArray(),
      db.stockMovements.where('storeId').equals(store.id).toArray(),
    ]))
    if (revision !== loadRevision.current) return
      setLoadError('')
    setCustomers(rows[0]); setSuppliers(rows[1]); setDebts(rows[2]); setPayments(rows[3]); setPaymentAllocations(rows[4])
    setPurchases(rows[5]); setPurchaseReturns(rows[6]); setCashMovements(rows[7]); setStockMovements(rows[8])
    } catch (caught) {
      if (revision === loadRevision.current) setLoadError(caught instanceof Error ? caught.message : 'تعذر تحميل حسابات الديون')
    } finally { if (revision === loadRevision.current) setLoading(false) }
  }, [store.id, supplierAccess, setLoading])

  async function reload() {
    setLoading(true)
    setLoadError('')
    await read()
  }

  useEffect(() => { void read(); return () => { loadRevision.current += 1 } }, [read])

  useEffect(() => {
    let active = true
    async function restorePendingPayment() {
      const pending = (await listPendingOperationIntents(store.id, 'payment')).filter(intent=>supplierAccess||(intent.payload as {partyType?:unknown})?.partyType==='customer')
      if (!active) return
      setPendingIntents(pending)
      const latest = pending.filter((intent) => intent.executionState !== 'completed').at(-1)
      if (!latest) return
      const command = latest.payload as { partyType: 'customer' | 'supplier'; partyId: string; amount: number; channel: string; note?: string }
      const party = command.partyType === 'customer'
        ? await db.customers.get(command.partyId)
        : await db.suppliers.get(command.partyId)
      if (!active) return
      if (!party || party.storeId !== store.id) {
        setError('العميل أو المورد المرتبط بمسودة التسديد غير متاح لهذا المحل.')
        return
      }
      setPartyType(command.partyType)
      setPartyId(command.partyId)
      setAmount(String(command.amount))
      setPaymentChannel(command.channel)
      setPaymentNote(command.note ?? '')
      setError('تمت استعادة مسودة تسديد غير مكتملة. راجعها ثم أعد المحاولة أو تجاهلها.')
    }
    void restorePendingPayment().then(() => { if (active) setRecoveryReady(true) }).catch((caught) => {
      if (active) setError(caught instanceof Error ? caught.message : 'تعذرت استعادة مسودة التسديد')
    })
    return () => { active = false }
  }, [store.id, recoveryRevision, supplierAccess, setRecoveryReady])

  async function acknowledgeCompleted(intent: OperationIntentRecord) {
    if (actionLock.current) throw new Error('توجد عملية قيد الحفظ')
    await acknowledgeCompletedOperationIntent(intent.id)
    const remaining = (await listPendingOperationIntents(store.id, 'payment')).filter(intent=>supplierAccess||(intent.payload as {partyType?:unknown})?.partyType==='customer')
    setPendingIntents(remaining)
    if (remaining.length > 0) setRecoveryRevision((value) => value + 1)
  }

  async function discardPending(intent: OperationIntentRecord) {
    if (actionLock.current) throw new Error('توجد عملية قيد الحفظ')
    await discardPendingOperationIntent(intent.id)
    const remaining = (await listPendingOperationIntents(store.id, 'payment')).filter(intent=>supplierAccess||(intent.payload as {partyType?:unknown})?.partyType==='customer')
    setPendingIntents(remaining)
    if (remaining.length > 0) setRecoveryRevision((value) => value + 1)
    else {
      setPartyId('')
      setAmount('')
      setPaymentNote('')
    }
  }

  const parties = partyType === 'customer' ? customers : suppliers
  const selectedParty = parties.find((party) => party.id === partyId)
  const hasRecoveredPayment = pendingIntents.some(intent => intent.executionState !== 'completed')

  // A payment draft belongs to one account. Never carry its amount, channel or
  // note into a different customer or supplier through a selector or card.
  function selectPaymentParty(nextType: 'customer' | 'supplier', nextId: string) {
    if (nextType === partyType && nextId === partyId) return
    setPartyType(nextType)
    setPartyId(nextId)
    setAmount('')
    setPaymentChannel('نقد كاش')
    setPaymentNote('')
    setError('')
    setSuccess('')
  }
  const paymentPreview = (() => {
    if (!selectedParty || !amount.trim()) return undefined
    try {
      const value = parseIntegerAmount(amount)
      return value > 0 && value <= selectedParty.balance ? selectedParty.balance - value : undefined
    } catch { return undefined }
  })()
  const selectedDebts = useMemo(
    () => debts
      .filter((debt) => debt.partyType === partyType && debt.partyId === partyId)
      .sort((a, b) => a.dateKey.localeCompare(b.dateKey)),
    [debts, partyType, partyId],
  )

  const supplierStatement = useMemo(() => partyType === 'supplier' && selectedParty
    ? buildSupplierStatement({storeId:store.id,supplierId:partyId,balance:selectedParty.balance,debts,purchases,returns:purchaseReturns,payments,allocations:paymentAllocations,cashMovements,stockMovements})
    : {rows:[],errors:[]}, [store.id,partyType,partyId,selectedParty,debts,purchases,purchaseReturns,payments,paymentAllocations,cashMovements,stockMovements])
  const supplierLedger = supplierStatement.rows
  const statementError = useMemo(() => {
    if (!selectedParty) return ''
    if (partyType === 'supplier') return supplierStatement.errors.join('؛ ')
    try {
      if (selectedDebts.some(d => !Number.isSafeInteger(d.originalAmount) || !Number.isSafeInteger(d.remainingAmount) || d.remainingAmount < 0 || d.remainingAmount > d.originalAmount || d.settled !== (d.remainingAmount === 0))
        || !Number.isSafeInteger(selectedParty.balance) || selectedParty.balance < 0
        || sumSafeIntegers(selectedDebts.map(d => d.remainingAmount)) !== selectedParty.balance) return 'الرصيد الحالي لا يطابق سجلات الديون'
      return ''
    } catch { return 'تعذر مطابقة الرصيد ضمن الحد الحسابي الآمن' }
  },[selectedParty,partyType,selectedDebts,supplierStatement])

  const supplierTotals = useMemo(() => ({ count: suppliers.length, balance: suppliers.reduce((sum, item) => sum + item.balance, 0), withDebt: suppliers.filter((item) => item.balance > 0).length }), [suppliers])

  function openDebtFor(type: 'customer' | 'supplier', id: string) {
    setOpeningTarget(previous => ({ partyType: type, partyId: id, revision: (previous?.revision ?? 0) + 1 }))
    void navigate('#opening-debt')
  }

  function closeDebtForm(destination = '') {
    setOpeningTarget(null)
    void navigate({ pathname: location.pathname, search: location.search, hash: destination }, { replace: true })
  }

  async function addCustomer() {
    setError('')
    setSuccess('')
    if (actionLock.current) return
    actionLock.current = true
    setSavingAction('customer')
    try {
      if (!customerName.trim()) throw new Error('يرجى إدخال اسم العميل')
      const customer = await createCustomer({
        storeId: store.id,
        name: customerName,
        phone: customerPhone,
        creditLimit: parseIntegerAmount(creditLimit || '0'),
      })
      setCustomerName('')
      setCustomerPhone('')
      setCreditLimit('0')
      if (supplierAccess && !hasRecoveredPayment) selectPaymentParty('customer', customer.id)
      setSuccess('تم إضافة العميل')
      await reload()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر إضافة العميل')
    } finally {
      actionLock.current = false
      setSavingAction(null)
    }
  }

  async function addSupplier() {
    if(!supplierAccess)return
    setError('')
    setSuccess('')
    if (actionLock.current) return
    actionLock.current = true
    setSavingAction('supplier')
    try {
      if (!supplierName.trim()) throw new Error('يرجى إدخال اسم المورد')
      const supplier = await createSupplier({ storeId: store.id, name: supplierName, phone: supplierPhone })
      setSupplierName('')
      setSupplierPhone('')
      if (!hasRecoveredPayment) selectPaymentParty('supplier', supplier.id)
      setSuccess('تم تسجيل المورد وإضافته إلى دليل الموردين')
      await reload()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر إضافة المورد')
    } finally { actionLock.current = false; setSavingAction(null) }
  }

  async function pay() {
    if (actionLock.current || !dataReady || !recoveryReady || !selectedParty) return
    setError('')
    setSuccess('')
    actionLock.current = true
    setSavingAction('payment')
    try {
      if(!supplierAccess&&partyType!=='customer')throw new Error('حساب الكاشير للتحصيل من العملاء فقط.')
      if (!partyId) throw new Error('يرجى اختيار عميل أو مورد')
      const paymentAmount = parseIntegerAmount(amount)
      const paymentCommand = {
        storeId: store.id,
        partyType,
        partyId,
        amount: paymentAmount,
        channel: paymentChannel,
        note: paymentNote,
      }
      const receipt = await executeWithOperationIntent(
        { storeId: store.id, operationType: 'payment', payload: paymentCommand },
        (idempotencyKey) => createPayment({ ...paymentCommand, idempotencyKey }),
        { requireOriginalPending: true, pendingScope: intent => supplierAccess || (intent.payload as {partyType?:unknown})?.partyType === 'customer' },
      )
      setAmount('')
      setPaymentNote('')
      const remainingIntents = (await listPendingOperationIntents(store.id, 'payment')).filter(intent => supplierAccess || (intent.payload as {partyType?:unknown})?.partyType === 'customer')
      setPendingIntents(remainingIntents)
      if (remainingIntents.length > 0) setRecoveryRevision((value) => value + 1)
      setSuccess(`${partyType === 'customer' ? 'تم تسديد دين العميل وإدخاله للصندوق' : 'تم تسديد دين المورد'} · إيصال ${receipt.id.slice(0, 8)} · ${formatMoney(receipt.amount)}`)
      await reload()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر التسديد')
      setRecoveryReady(false); setRecoveryRevision(value => value + 1)
    } finally {
      actionLock.current = false
      setSavingAction(null)
    }
  }


  function createStatementPdfFile(): File {
    if (!selectedParty) throw new Error('اختر الحساب أولاً.')
    const rows = partyType === 'supplier'
      ? supplierLedger.map((item) => ({ label: `${item.dateKey} · ${item.title}`, detail: item.detail, amount: `+${formatMoney(item.increase)} / -${formatMoney(item.decrease)} · ${formatMoney(item.balance)}` }))
      : selectedDebts.map((debt) => ({ label: debt.dateKey, detail: `${debtStatementLabel(debt, store.id)} · أصل ${formatMoney(debt.originalAmount)} · ${debt.settled ? 'مسدد' : 'مفتوح'}`, amount: formatMoney(debt.remainingAmount) }))
    const safeName = selectedParty.name.trim().replaceAll(' ', '-') || 'account'
    return createArabicPdf({
      storeName: store.name, title: `كشف حساب ${selectedParty.name}`, reference: selectedParty.id.slice(0, 8),
      date: new Date().toLocaleDateString('ar-YE'),
      columns: { label: 'التاريخ / البيان', detail: 'تفاصيل الحركة', amount: 'المبلغ / الرصيد' },
      rows, totals: [{ label: 'الرصيد الحالي', value: formatMoney(selectedParty.balance), emphasis: true }],
    }, `كشف-حساب-${safeName}.pdf`)
  }

  function printStatement() {
    if (!selectedParty) return
    if (!dataReady) { setError('أعد تحميل الحسابات أولاً'); return }
    if (statementError) { setError(statementError); return }
    const win = window.open('', '_blank', 'width=700,height=600')
    if (!win) { setError('المتصفح منع فتح نافذة الكشف'); return }
    const rows = partyType === 'supplier'
      ? supplierLedger.map((item) => `<tr><td>${escapeHtml(item.dateKey)}</td><td>${escapeHtml(item.title)} · ${escapeHtml(item.detail)}</td><td>${formatMoney(item.increase)}</td><td>${formatMoney(item.decrease)}</td><td>${formatMoney(item.balance)}</td></tr>`).join('')
      : selectedDebts.map((debt) => `<tr><td>${escapeHtml(debt.dateKey)}</td><td>${escapeHtml(debtStatementLabel(debt, store.id))}</td><td>${formatMoney(debt.originalAmount)}</td><td>${formatMoney(debt.remainingAmount)}</td><td>${debt.settled ? 'مسدد' : 'مفتوح'}</td></tr>`).join('')
    win.document.write(`
      <!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>كشف حساب</title><style>${buildA4StatementPrintCss()}</style></head><body>
      <h2>${escapeHtml(store.name)}</h2><h3>كشف حساب ${escapeHtml(selectedParty.name)}</h3>
      <table><thead><tr><th>التاريخ</th><th>البيان</th><th>${partyType === 'supplier' ? 'عليه' : 'الدين الأصلي'}</th><th>${partyType === 'supplier' ? 'له' : 'المتبقي'}</th><th>${partyType === 'supplier' ? 'الرصيد الجاري' : 'الحالة'}</th></tr></thead><tbody>${rows}</tbody></table>
      <p class="statement-total">الرصيد الحالي: ${formatMoney(selectedParty.balance)}</p><div class="actions"><button onclick="window.print();window.close()">طباعة / حفظ PDF</button></div>
      </body></html>`)
    win.document.close()
  }

  async function shareStatementPdf() {
    if (!selectedParty) return
    if (!dataReady) { setError('أعد تحميل الحسابات أولاً'); return }
    if (statementError) { setError(statementError); return }
    try {
      const result = await sharePdfViaSystem(createStatementPdfFile(), `كشف حساب ${selectedParty.name}`, `كشف حساب ${selectedParty.name} من ${store.name} · الرصيد الحالي ${formatMoney(selectedParty.balance)}`)
      setError(result === 'downloaded' ? 'تم تنزيل كشف الحساب PDF؛ يمكنك فتحه أو مشاركته من ملفات الجهاز.' : '')
    } catch (caught) {
      if (caught instanceof Error && caught.name === 'AbortError') return
      setError(caught instanceof Error ? caught.message : 'تعذرت مشاركة كشف الحساب PDF')
    }
  }

  async function shareStatementPdfWhatsApp() {
    if (partyType !== 'customer' || !selectedParty || !('phone' in selectedParty) || !selectedParty.phone) { setError('إرسال كشف الحساب PDF عبر واتساب متاح للعميل الذي لديه رقم هاتف.'); return }
    if (!dataReady) { setError('أعد تحميل الحسابات أولاً'); return }
    if (statementError) { setError(statementError); return }
    const phone = normalizeYemenPhone(selectedParty.phone)
    if (!phone) { setError('رقم هاتف العميل غير صالح. راجعه في بيانات العميل.'); return }
    const file = createStatementPdfFile()
    const message = `السلام عليكم ${selectedParty.name}، نرسل لكم كشف حسابكم من ${store.name}. الرصيد الحالي: ${formatMoney(selectedParty.balance)}.`
    try {
      const result = await sharePdfViaWhatsApp(file, phone, message)
      setError(result === 'downloaded' ? 'تم تنزيل كشف الحساب وفتح محادثة واتساب. أرفق ملف PDF الذي تم تنزيله لإكمال الإرسال.' : 'تم تنزيل كشف الحساب، لكن المتصفح منع فتح واتساب. افتح محادثة العميل وأرفق ملف PDF يدوياً.')
    } catch (caught) {
      if (caught instanceof Error && caught.name === 'AbortError') return
      setError(caught instanceof Error ? caught.message : 'تعذر تجهيز كشف الحساب PDF')
    }
  }

  function getReminderDetails() {
    if (partyType !== 'customer' || !selectedParty || !('phone' in selectedParty) || !selectedParty.phone) {
      setError('أضف رقم هاتف العميل أولاً.')
      return null
    }
    if (selectedParty.balance <= 0) {
      setError('لا يوجد رصيد مستحق على هذا العميل حالياً.')
      return null
    }
    const phone = normalizeYemenPhone(selectedParty.phone)
    if (!phone) {
      setError('رقم الهاتف غير مكتمل أو غير صالح. راجعه في بيانات العميل.')
      return null
    }
    if (!dataReady) { setError('أعد تحميل الحسابات أولاً'); return null }
    if (statementError) { setError(statementError); return null }
    const message = buildDebtReminderMessage(getDebtReminderTemplate(store.id), {
      customerName: selectedParty.name,
      storeName: store.name,
      balance: formatMoney(selectedParty.balance),
    })
    setError('')
    return { phone, message }
  }

  function openWhatsApp() {
    const details = getReminderDetails()
    if (!details) return
    window.open(`https://wa.me/${details.phone}?text=${encodeURIComponent(details.message)}`, '_blank', 'noopener,noreferrer')
  }

  function openSms() {
    const details = getReminderDetails()
    if (!details) return
    window.location.href = `sms:${details.phone}?body=${encodeURIComponent(details.message)}`
  }

  return (
    <main dir="rtl" className={`page-debt premium-finance-page mx-auto w-full max-w-6xl px-3 py-5 sm:px-5 md:px-8 ${store.activity !== 'restaurant' ? 'retail-layout-refined' : ''}`}>
      {loading && <p role="status" className="ui-surface p-3 text-sm text-[var(--ds-muted)]">جارٍ تحميل الحسابات...</p>}
      {loadError && <div role="alert" className="ui-surface p-3 text-sm"><p>تعذر تحديث الحسابات. لا يعني ذلك فشل عملية حفظ سابقة.</p><button type="button" disabled={savingAction !== null} onClick={() => void reload()} className="ui-button ui-button-secondary mt-2">إعادة تحميل الحسابات</button></div>}
      {!recoveryReady && <button type="button" disabled={savingAction !== null} onClick={() => setRecoveryRevision(value => value + 1)} className="ui-button ui-button-secondary">إعادة التحقق من مسودات التسديد</button>}
      {statementError && <p role="alert" className="mb-3 rounded-xl border border-notice-200 bg-notice-50 p-3 text-sm text-notice-800 dark:border-notice-800 dark:bg-notice-950/40 dark:text-notice-200">كشف الحساب يحتاج إلى مراجعة: {statementError}. أوقفنا الطباعة والمشاركة حتى تتم المطابقة.</p>}
      <PendingOperationIntents intents={pendingIntents} onDiscard={discardPending} onAcknowledge={acknowledgeCompleted} />
      {hasRecoveredPayment && <p className="mt-3 rounded-xl border border-notice-300 bg-notice-50 p-3 text-sm text-notice-900 dark:border-notice-800 dark:bg-notice-950/30 dark:text-notice-200" role="status">توجد عملية تسديد معلقة. راجع بياناتها قبل المتابعة؛ تم تعطيل تبديل الحساب واختصارات تعبئة كامل الرصيد مؤقتاً.</p>}
      <header className="premium-page-header flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <FeatureTitle icon={HandCoins} kind="credit" eyebrow="إدارة الحسابات والتحصيل" title="العملاء والديون">
          اعرف المستحقات بسرعة، وسجّل التسديد، وتابع التواصل مع العملاء من مساحة واحدة.
        </FeatureTitle>
        {supplierAccess && <button type="button" className="ui-button ui-button-primary" aria-haspopup="dialog"
          onClick={() => openDebtFor('customer', '')} disabled={savingAction !== null}>
          <Plus size={19} aria-hidden="true" /> إضافة دين
        </button>}
      </header>
      <nav className="debt-jumps" aria-label="إجراءات الحسابات">
        <button type="button" onClick={() => void navigate('#collect-payment')}><HandCoins aria-hidden="true" /> تحصيل دين</button>
        <button type="button" onClick={() => void navigate('#new-customer')}><UserPlus aria-hidden="true" /> عميل جديد</button>
        {supplierAccess && <button type="button" onClick={() => void navigate('#new-supplier')}><Truck aria-hidden="true" /> مورد جديد</button>}
      </nav>
      {supplierAccess && <OpeningDebtForm store={store} customers={customers} suppliers={suppliers} target={openingTarget}
        open={debtOpen} onOpen={() => void navigate('#opening-debt')} onDismiss={closeDebtForm}
        busy={savingAction !== null || !dataReady}
        isActionLocked={() => actionLock.current}
        tryBeginAction={() => { if (actionLock.current) return false; actionLock.current = true; setSavingAction('opening-debt'); return true }}
        endAction={() => { actionLock.current = false; setSavingAction(null) }}
        onSaved={reload} />}

      {store.activity !== 'restaurant' && customers.length > 0 && (
        <section className="mt-5 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-ds-surface-soft" aria-label="البحث في حسابات العملاء">
          <label className="block text-sm font-bold">البحث عن عميل
            <input type="search" value={customerQuery} onChange={(event) => setCustomerQuery(event.target.value)} placeholder="الاسم أو رقم الهاتف" className="mt-2 min-h-11 w-full rounded-xl border border-slate-300 bg-transparent px-3 dark:border-slate-600" />
          </label>
          <label className="mt-3 flex min-h-11 items-center gap-2 text-sm font-bold"><input type="checkbox" checked={outstandingOnly} onChange={(event) => setOutstandingOnly(event.target.checked)} /> عرض العملاء الذين عليهم رصيد فقط</label>
        </section>
      )}
      {dataReady && customers.length === 0 && (
        <div className="mt-5 rounded-2xl border border-dashed border-slate-300 bg-white p-5 dark:border-slate-700 dark:bg-ds-surface">
          <p className="font-extrabold text-slate-800 dark:text-slate-100">لا يوجد عملاء مسجلون بعد</p>
          <p className="mt-1 text-sm leading-6 text-slate-500 dark:text-slate-400">يمكنك إضافة العميل هنا عند الحاجة للبيع الآجل. البيع النقدي لا يحتاج إلى تسجيل عميل.</p>
        </div>
      )}
      {store.activity !== 'restaurant' && customers.length > 0 && customers.filter((customer) => store.activity === 'restaurant' || ((!outstandingOnly || customer.balance > 0) && (customer.name.toLocaleLowerCase().includes(customerQuery.trim().toLocaleLowerCase()) || (customer.phone || '').includes(customerQuery.trim())))).length === 0 && <p role="status" className="mt-4 rounded-xl border border-dashed p-4 text-sm text-slate-500">لا يوجد عملاء مطابقون للبحث.</p>}
      <section className="debt-accounts mt-5">
        {customers.filter((customer) => store.activity === 'restaurant' || ((!outstandingOnly || customer.balance > 0) && (customer.name.toLocaleLowerCase().includes(customerQuery.trim().toLocaleLowerCase()) || (customer.phone || '').includes(customerQuery.trim())))).map((customer) => (
          <article key={customer.id} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-[0_4px_18px_rgba(22,50,79,.045)] transition duration-150 hover:-translate-y-0.5 hover:shadow-md dark:border-slate-700 dark:bg-ds-surface-soft">
            <div className="flex items-center gap-3">
              <span className="ui-initial" aria-hidden="true">{Array.from(customer.name.trim())[0]}</span>
              <div className="min-w-0">
                <h2 className="break-words font-extrabold text-[var(--ds-ink)]">{customer.name}</h2>
                <p className="text-sm text-[var(--ds-muted)]"><bdi>{customer.phone || 'بدون هاتف'}</bdi></p>
              </div>
            </div>
            <p className="debt-balance mt-3 text-xl font-bold tabular-nums tracking-tight text-ds-ink dark:text-slate-100">{store.activity === 'restaurant' ? 'الرصيد:' : customer.balance > 0 ? 'مستحق للمحل:' : 'الرصيد:'} {formatMoney(customer.balance)}</p>
            <p className="text-sm">حد الدين: {customer.creditLimit ? `${formatMoney(customer.creditLimit)}` : 'غير محدود'}</p>
            {supplierAccess && <button type="button" disabled={savingAction !== null} className="ui-button ui-button-primary mt-3 w-full" onClick={() => openDebtFor('customer', customer.id)}>إضافة دين</button>}
            {customer.balance > 0 && <button type="button" disabled={savingAction !== null || hasRecoveredPayment || !dataReady || !recoveryReady} aria-label={`تحصيل من ${customer.name}`} className="ui-button ui-button-secondary mt-2 w-full" onClick={() => { if (actionLock.current || savingAction !== null || hasRecoveredPayment || !dataReady || !recoveryReady) return; selectPaymentParty('customer', customer.id); void navigate('#collect-payment') }}>تحصيل هذا الحساب</button>}
          </article>
        ))}
      </section>

      <section id="new-customer" tabIndex={-1} className="contact-editor ui-surface mt-6 p-5">
        <div className="mb-5"><p className="text-xs font-bold text-ds-action">دليل العملاء</p><h2 className="mt-1 text-lg font-bold text-ds-ink dark:text-slate-100">إضافة عميل</h2></div>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">أدخل بيانات العميل عند البيع الآجل أو متابعة رصيده.</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-xs font-bold text-slate-600 dark:text-slate-300">اسم العميل
            <input className="ui-field mt-1 text-sm" placeholder="مثلاً: أحمد محمد" value={customerName} onChange={(event) => setCustomerName(event.target.value)} />
          </label>
          <label className="text-xs font-bold text-slate-600 dark:text-slate-300">رقم الهاتف
            <input type="tel" className="ui-field mt-1 text-sm" placeholder="7XXXXXXXX" value={customerPhone} onChange={(event) => setCustomerPhone(event.target.value)} />
          </label>
          <label className="text-xs font-bold text-slate-600 dark:text-slate-300">حد الدين · ر.ي
            <input inputMode="numeric" className="ui-field mt-1 text-sm" placeholder="0 يعني بلا حد" value={creditLimit} onChange={(event) => setCreditLimit(event.target.value)} />
          </label>
          <button type="button" disabled={savingAction !== null} aria-busy={savingAction === 'customer'} className="ui-button ui-button-primary " onClick={addCustomer}>{savingAction === 'customer' && <span className="ui-button-spinner" aria-hidden="true" />}{savingAction === 'customer' ? 'جارٍ إضافة العميل...' : 'إضافة عميل'}</button>
        </div>
      </section>

      {supplierAccess && <><section id="new-supplier" tabIndex={-1} className="contact-editor ui-surface mt-6 p-5">
        <div className="mb-4"><p className="text-xs font-bold text-ds-action">دليل الموردين</p><h2 className="mt-1 text-lg font-bold text-ds-ink dark:text-slate-100">تسجيل مورد جديد</h2><p className="mt-1 text-xs text-slate-500">سجّل المورد مرة واحدة، ثم اربط به فواتير الشراء والتسديدات والمرتجعات.</p></div>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-xs font-bold text-slate-600 dark:text-slate-300">اسم المورد<input className="ui-field mt-1 text-sm" placeholder="اسم المورد أو الشركة" value={supplierName} onChange={(event) => setSupplierName(event.target.value)} /></label>
          <label className="text-xs font-bold text-slate-600 dark:text-slate-300">رقم الهاتف<input type="tel" className="ui-field mt-1 text-sm" placeholder="اختياري" value={supplierPhone} onChange={(event) => setSupplierPhone(event.target.value)} /></label>
          <button type="button" disabled={savingAction !== null} onClick={() => void addSupplier()} aria-busy={savingAction === 'supplier'} className="ui-button ui-button-primary self-end ">{savingAction === 'supplier' && <span className="ui-button-spinner" aria-hidden="true" />}{savingAction === 'supplier' ? 'جارٍ الحفظ...' : 'إضافة المورد'}</button>
        </div>
      </section>
      <section className="supplier-totals mt-5 grid gap-3 sm:grid-cols-3">
        <article className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-ds-surface-soft"><p className="text-xs text-slate-500">عدد الموردين</p><p className="mt-2 text-2xl font-black tabular-nums">{supplierTotals.count}</p></article>
        <article className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-ds-surface-soft"><p className="text-xs text-slate-500">موردون لديهم رصيد</p><p className="mt-2 text-2xl font-black tabular-nums">{supplierTotals.withDebt}</p></article>
        <article className="rounded-2xl border border-notice-200 bg-notice-50 p-4 dark:border-notice-300/20 dark:bg-notice-300/[0.06]"><p className="text-xs text-notice-800 dark:text-notice-200">إجمالي مستحقات الموردين</p><p className="mt-2 text-2xl font-black tabular-nums text-notice-950 dark:text-notice-100">{formatMoney(supplierTotals.balance)}</p></article>
      </section></>}


      <section id="collect-payment" tabIndex={-1} aria-labelledby="collect-payment-title" style={{ scrollMarginTop: 'calc(var(--workspace-header-height, 68px) + 16px)' }} className="ui-surface mt-6 min-w-0 rounded-3xl p-4 sm:p-6">
        <div className="mb-5"><p className="text-xs font-bold text-[var(--ds-muted)]">تحصيل المستحقات</p><h2 id="collect-payment-title" className="mt-1 text-lg font-bold text-[var(--ds-ink)]">{partyType === 'customer' ? 'تحصيل دين من عميل' : 'تسديد مستحقات مورد'}</h2></div>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{partyType === 'customer' ? 'اختر العميل، ثم أدخل المبلغ المستلم وطريقة الدفع.' : 'اختر المورد، ثم أدخل المبلغ المدفوع وطريقة الدفع.'}</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <label className="text-xs font-bold text-slate-600 dark:text-slate-300">نوع الحساب
          <select aria-label="نوع الحساب" className="ui-field mt-1 text-sm" value={partyType} disabled={savingAction !== null || hasRecoveredPayment || !dataReady || !recoveryReady} onChange={(event) => selectPaymentParty(event.target.value === 'supplier' && supplierAccess ? 'supplier' : 'customer', '')}>
            <option value="customer">عميل</option>
            {supplierAccess && <option value="supplier">مورد</option>}
          </select>
          </label>
          <label className="text-xs font-bold text-slate-600 dark:text-slate-300">{partyType === 'customer' ? 'العميل' : 'المورد'}
          <select aria-label={partyType === 'customer' ? 'العميل' : 'المورد'} aria-required="true" className="ui-field mt-1 text-sm" value={partyId} disabled={savingAction !== null || hasRecoveredPayment || !dataReady || !recoveryReady} onChange={(event) => selectPaymentParty(partyType, event.target.value)}>
            <option value="">اختر {partyType === 'customer' ? 'العميل' : 'المورد'}</option>
            {parties.map((party) => <option key={party.id} value={party.id}>{party.name} · {formatMoney(party.balance)}</option>)}
          </select>
          </label>
          <label className="text-xs font-bold text-slate-600 dark:text-slate-300">مبلغ التسديد · ر.ي
          <input aria-label="مبلغ التسديد · ر.ي" inputMode="numeric" className="ui-field mt-1 text-sm" placeholder="أدخل المبلغ" value={amount} disabled={savingAction !== null} onChange={(event) => setAmount(event.target.value)} />
          </label>
          <label className="text-xs font-bold text-slate-600 dark:text-slate-300">طريقة الدفع
          <select className="ui-field mt-1 text-sm" value={paymentChannel} disabled={savingAction !== null} onChange={(event) => setPaymentChannel(event.target.value)}>
            <option>نقد كاش</option>
            <option>جيب</option>
            <option>جوالي</option>
            <option>تحويل بنكي</option>
          </select>
          </label>
          <label className="text-xs font-bold text-slate-600 dark:text-slate-300">ملاحظة التسديد
            <input className="ui-field mt-1 text-sm" placeholder="اختياري · رقم فاتورة أو ملاحظة" value={paymentNote} disabled={savingAction !== null} onChange={(event) => setPaymentNote(event.target.value)} />
          </label>
          <button type="button" disabled={savingAction !== null || !dataReady || !recoveryReady || !selectedParty} aria-busy={savingAction === 'payment'} className="ui-button ui-button-primary " onClick={pay}>{savingAction === 'payment' && <span className="ui-button-spinner" aria-hidden="true" />}{savingAction === 'payment' ? 'جارٍ تسجيل التسديد...' : 'تسديد'}</button>
        </div>

        {store.activity !== 'restaurant' && selectedParty && (
          <div className="mt-4 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-ds-surface-soft" aria-live="polite">
            <p className="text-sm font-bold">{partyType === 'customer' ? 'تحصيل من العميل' : 'دفع للمورد'} · {selectedParty.name}</p>
            <div className="mt-3 grid grid-cols-2 gap-3">
              <div><p className="text-xs text-slate-500">الرصيد قبل التسديد</p><p className="mt-1 font-black tabular-nums">{formatMoney(selectedParty.balance)}</p></div>
              <div><p className="text-xs text-slate-500">المتبقي بعد التسديد المتوقع</p><p className="mt-1 font-black tabular-nums">{paymentPreview === undefined ? '—' : formatMoney(paymentPreview)}</p></div>
            </div>
            <button type="button" disabled={savingAction !== null || selectedParty.balance <= 0 || hasRecoveredPayment || !dataReady || !recoveryReady} onClick={() => setAmount(String(selectedParty.balance))} className="ui-button ui-button-secondary mt-3">تعبئة كامل الرصيد</button>
          </div>
        )}
        {selectedParty && (
          <div className="mt-5 rounded-2xl border border-slate-200 bg-ds-surface-soft p-4 dark:border-slate-700 dark:bg-ds-surface-soft">
            <p className="mb-2 text-xs font-extrabold text-slate-700 dark:text-slate-200">كشف الحساب والتذكير بالديون</p>
            <div className="flex flex-wrap gap-2">
            <button type="button" className="ui-button ui-button-secondary" onClick={printStatement}>طباعة كشف الحساب</button>
            <button type="button" className="ui-button ui-button-secondary" onClick={() => void shareStatementPdf()}>مشاركة كشف PDF</button>
            {partyType === 'customer' && <button type="button" className="ui-button ui-button-secondary" onClick={() => void shareStatementPdfWhatsApp()}>إرسال كشف PDF عبر واتساب</button>}
            {partyType === 'customer' && (
              <>
                <button type="button" className="ui-button ui-button-secondary" onClick={openWhatsApp}>تجهيز رسالة واتساب</button>
                <button type="button" className="ui-button ui-button-secondary" onClick={openSms}>تجهيز رسالة SMS</button>
              </>
            )}
            </div>
          </div>
        )}

        {selectedDebts.length > 0 && (
          <div className="mt-5 overflow-x-auto">
            <table className="min-w-full text-start text-sm">
              <thead><tr className="border-b"><th>التاريخ</th><th>البيان</th><th>الأصل</th><th>المتبقي</th><th>الحالة</th></tr></thead>
              <tbody>
                {selectedDebts.map((debt) => (
                  <tr key={debt.id} className="border-b">
                    <td className="p-2">{debt.dateKey}</td>
                    <td className="p-2">{debtSourceLabel(debt, store.id)}{debt.note && <span className="block whitespace-pre-wrap break-words text-xs">{debt.note}</span>}</td>
                    <td className="p-2">{formatMoney(debt.originalAmount)}</td>
                    <td className="p-2">{formatMoney(debt.remainingAmount)}</td>
                    <td className="p-2">{debt.settled ? 'مسدد' : 'مفتوح'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {error && <p className="mt-4 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-300/20 dark:bg-red-300/[0.06] dark:text-red-200" role="alert">{error}</p>}
        {success && <p className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:border-emerald-300/20 dark:bg-emerald-300/[0.06] dark:text-emerald-200" role="status">{success}</p>}
      </section>

      {supplierAccess && partyType === 'supplier' && (
        <section className="mt-6 space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-2"><div><p className="text-xs font-bold text-ds-action">إدارة الحسابات التجارية</p><h2 className="mt-1 text-lg font-bold text-ds-ink dark:text-slate-100">دليل الموردين وكشوف حساباتهم</h2></div><div className="flex items-center gap-2"><span className="text-xs text-slate-500">اختر مورداً لعرض كشفه التفصيلي</span><button type="button" onClick={() => void reload()} className="ui-button ui-button-secondary text-xs">تحديث الحسابات</button></div></div>
          {suppliers.length === 0 ? <p className="rounded-2xl border border-dashed p-5 text-sm text-slate-500">ابدأ بإضافة المورد أعلاه، أو سجّل فاتورة شراء باسمه.</p> : <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{suppliers.map((supplier) => <button type="button" key={supplier.id} onClick={() => selectPaymentParty('supplier', supplier.id)} disabled={savingAction !== null || hasRecoveredPayment || !dataReady || !recoveryReady} aria-pressed={partyId === supplier.id} className={'rounded-2xl border p-4 text-start transition ' + (partyId === supplier.id ? 'border-ds-action bg-ds-action/5 ring-2 ring-ds-action/10' : 'border-slate-200 bg-white dark:border-slate-700 dark:bg-ds-surface-soft')}><span className="block font-extrabold text-slate-900 dark:text-slate-100">{supplier.name}</span><span className="mt-1 block text-xs text-slate-500">{supplier.phone || 'بدون رقم هاتف'}</span><span className="mt-3 block text-lg font-black tabular-nums">{formatMoney(supplier.balance)}</span><span className="text-[11px] text-slate-500">الرصيد المستحق للمورد</span></button>)}</div>}
          {selectedParty && partyType === 'supplier' && <div className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-ds-surface-soft">
            <div className="border-b border-slate-100 p-5 dark:border-slate-700"><div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-xs font-bold text-ds-action">كشف حساب المورد</p><h3 className="mt-1 text-xl font-black text-slate-900 dark:text-slate-100">{selectedParty.name}</h3><p className="mt-1 text-xs text-slate-500">{'phone' in selectedParty ? selectedParty.phone || 'بدون رقم هاتف' : ''}</p></div><div className="text-end"><p className="text-xs text-slate-500">الرصيد الحالي</p><p className="text-2xl font-black tabular-nums text-notice-700">{formatMoney(selectedParty.balance)}</p></div></div><div className="mt-4 flex flex-wrap gap-2"><button type="button" onClick={printStatement} className="ui-button ui-button-secondary">طباعة كشف الحساب</button><button type="button" onClick={() => { setAmount(String(selectedParty.balance)); setError('') }} disabled={savingAction !== null || selectedParty.balance <= 0 || hasRecoveredPayment || !dataReady || !recoveryReady} className="ui-button ui-button-primary">تسديد كامل الرصيد</button></div></div>
            <div className="grid gap-3 p-5 sm:grid-cols-3"><div className="rounded-xl bg-slate-50 p-3 dark:bg-white/5"><p className="text-xs text-slate-500">فواتير الشراء</p><p className="mt-1 font-bold tabular-nums">{purchases.filter((item) => item.supplierId === selectedParty.id).length}</p></div><div className="rounded-xl bg-slate-50 p-3 dark:bg-white/5"><p className="text-xs text-slate-500">التسديدات</p><p className="mt-1 font-bold tabular-nums">{payments.filter((item) => item.partyType === 'supplier' && item.partyId === selectedParty.id).length}</p></div><div className="rounded-xl bg-slate-50 p-3 dark:bg-white/5"><p className="text-xs text-slate-500">المرتجعات</p><p className="mt-1 font-bold tabular-nums">{purchaseReturns.filter((item) => purchases.some((purchase) => purchase.id === item.purchaseId && purchase.supplierId === selectedParty.id)).length}</p></div></div>
            <div className="overflow-x-auto px-5 pb-5"><h4 className="mb-3 font-bold text-slate-800 dark:text-slate-100">الحركة المالية للمورد</h4>{supplierLedger.length === 0 ? <p className="rounded-xl bg-slate-50 p-5 text-center text-sm text-slate-500 dark:bg-white/5">لا توجد حركات آجلة مسجلة لهذا المورد حتى الآن.</p> : <table className="min-w-[720px] w-full text-start text-sm"><thead><tr className="bg-slate-50 text-xs text-slate-500 dark:bg-white/5"><th className="p-3">التاريخ</th><th className="p-3">البيان</th><th className="p-3">عليه</th><th className="p-3">له</th><th className="p-3">الرصيد الجاري</th></tr></thead><tbody>{supplierLedger.map((item) => <tr key={item.id} className="border-t border-slate-100 dark:border-slate-700"><td className="p-3 tabular-nums">{item.dateKey}</td><td className="p-3"><strong>{item.title}</strong><span className="block text-xs text-slate-500">{item.detail}</span></td><td className="p-3 tabular-nums">{item.increase ? formatMoney(item.increase) : '—'}</td><td className="p-3 tabular-nums">{item.decrease ? formatMoney(item.decrease) : '—'}</td><td className="p-3 font-bold tabular-nums">{formatMoney(item.balance)}</td></tr>)}</tbody></table>}</div>
          </div>}
        </section>
      )}
    </main>
  )
}
