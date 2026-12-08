import { useEffect, useMemo, useState } from 'react'
import { db } from '../../data/db'
import { enqueueSyncEvent } from '../../data/syncOutbox'
import { createPayment } from '../../domain/operations'
import { formatMoney, parseIntegerAmount } from '../../domain/money'
import type { Customer, Debt, Store, Supplier } from '../../domain/types'
import { normalizeYemenPhone } from '../../domain/phone'
import { buildDebtReminderMessage, getDebtReminderTemplate } from '../../domain/debtReminderTemplate'
import { createArabicPdf, sharePdfViaWhatsApp } from '../../domain/pdfShare'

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
  const [customers, setCustomers] = useState<Customer[]>([])
  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  const [debts, setDebts] = useState<Debt[]>([])
  const [partyType, setPartyType] = useState<'customer' | 'supplier'>('customer')
  const [partyId, setPartyId] = useState('')
  const [amount, setAmount] = useState('')
  const [paymentChannel, setPaymentChannel] = useState('نقد كاش')
  const [customerName, setCustomerName] = useState('')
  const [customerPhone, setCustomerPhone] = useState('')
  const [creditLimit, setCreditLimit] = useState('0')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [savingAction, setSavingAction] = useState<'customer' | 'payment' | null>(null)

  async function reload() {
    setCustomers(await db.customers.where('storeId').equals(store.id).toArray())
    setSuppliers(await db.suppliers.where('storeId').equals(store.id).toArray())
    setDebts(await db.debts.where('storeId').equals(store.id).toArray())
  }

  useEffect(() => { void reload() }, [store.id])

  const parties = partyType === 'customer' ? customers : suppliers
  const selectedParty = parties.find((party) => party.id === partyId)
  const selectedDebts = useMemo(
    () => debts
      .filter((debt) => debt.partyType === partyType && debt.partyId === partyId)
      .sort((a, b) => a.dateKey.localeCompare(b.dateKey)),
    [debts, partyType, partyId],
  )

  async function addCustomer() {
    setError('')
    setSuccess('')
    if (savingAction) return
    setSavingAction('customer')
    try {
      if (!customerName.trim()) throw new Error('يرجى إدخال اسم العميل')
      const timestamp = new Date().toISOString()
      const customer: Customer = {
        id: crypto.randomUUID(),
        storeId: store.id,
        createdAt: timestamp,
        updatedAt: timestamp,
        name: customerName.trim(),
        phone: customerPhone.trim() || undefined,
        creditLimit: parseIntegerAmount(creditLimit || '0'),
        balance: 0,
      }
      await db.transaction('rw', [db.customers, db.syncOutbox], async () => {
        await db.customers.put(customer)
        await enqueueSyncEvent({
          storeId: store.id,
          eventType: 'customer.created',
          idempotencyKey: `customer:create:${customer.id}`,
          payload: { schemaVersion: 1, customer },
        })
      })
      setCustomerName('')
      setCustomerPhone('')
      setCreditLimit('0')
      setSuccess('تم إضافة العميل')
      await reload()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر إضافة العميل')
    } finally {
      setSavingAction(null)
    }
  }

  async function pay() {
    setError('')
    setSuccess('')
    if (savingAction) return
    setSavingAction('payment')
    try {
      if (!partyId) throw new Error('يرجى اختيار عميل أو مورد')
      const paymentAmount = parseIntegerAmount(amount)
      const receipt = await createPayment({
        storeId: store.id,
        partyType,
        partyId,
        amount: paymentAmount,
        channel: paymentChannel,
        idempotencyKey: crypto.randomUUID(),
      })
      setAmount('')
      setSuccess(`${partyType === 'customer' ? 'تم تسديد دين العميل وإدخاله للصندوق' : 'تم تسديد دين المورد'} · إيصال ${receipt.id.slice(0, 8)} · ${formatMoney(receipt.amount)}`)
      await reload()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر التسديد')
    } finally {
      setSavingAction(null)
    }
  }

  function printStatement() {
    if (!selectedParty) return
    const win = window.open('', '_blank', 'width=700,height=600')
    if (!win) {
      setError('المتصفح منع فتح نافذة الكشف')
      return
    }
    const rows = selectedDebts.map((debt) => (
      `<tr><td>${escapeHtml(debt.dateKey)}</td><td>${formatMoney(debt.originalAmount)}</td><td>${formatMoney(debt.remainingAmount)}</td><td>${debt.settled ? 'مسدد' : 'مفتوح'}</td></tr>`
    )).join('')
    win.document.write(`
      <html dir="rtl"><head><title>كشف حساب</title></head><body>
      <h2>${escapeHtml(store.name)}</h2><h3>كشف حساب ${escapeHtml(selectedParty.name)}</h3>
      <table border="1" cellpadding="8"><thead><tr><th>التاريخ</th><th>الأصل</th><th>المتبقي</th><th>الحالة</th></tr></thead><tbody>${rows}</tbody></table>
      <h3>الرصيد الحالي: ${formatMoney(selectedParty.balance)}</h3>
      <button onclick="print();close()">طباعة</button>
      </body></html>
    `)
    win.document.close()
  }

  async function shareStatementPdfWhatsApp() {
    if (partyType !== 'customer' || !selectedParty || !('phone' in selectedParty) || !selectedParty.phone) {
      setError('إرسال كشف الحساب PDF عبر واتساب متاح للعميل الذي لديه رقم هاتف.')
      return
    }
    const phone = normalizeYemenPhone(selectedParty.phone)
    if (!phone) {
      setError('رقم هاتف العميل غير صالح. راجعه في بيانات العميل.')
      return
    }
    const rows = selectedDebts.map((debt) => ({
      label: debt.dateKey,
      detail: debt.settled ? 'مسدد' : 'مفتوح',
      amount: formatMoney(debt.remainingAmount),
    }))
    const file = createArabicPdf({
      storeName: store.name,
      title: `كشف حساب ${selectedParty.name}`,
      reference: selectedParty.id.slice(0, 8),
      date: new Date().toLocaleDateString('ar-YE'),
      rows,
      totals: [{ label: 'الرصيد الحالي المستحق', value: formatMoney(selectedParty.balance), emphasis: true }],
    }, `كشف-حساب-${selectedParty.name.replace(/[^\p{L}\p{N}-]/gu, '-')}.pdf`)
    const message = `السلام عليكم ${selectedParty.name}، نرسل لكم كشف حسابكم من ${store.name}. الرصيد الحالي: ${formatMoney(selectedParty.balance)}.`
    try {
      const result = await sharePdfViaWhatsApp(file, phone, message)
      setError(result === 'downloaded' ? 'تم تنزيل كشف الحساب وفتح محادثة واتساب. أرفق ملف PDF الذي تم تنزيله لإكمال الإرسال.' : result === 'downloaded-popup-blocked' ? 'تم تنزيل كشف الحساب، لكن المتصفح منع فتح واتساب. افتح محادثة العميل وأرفق ملف PDF يدوياً.' : '')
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
    <main className="mx-auto w-full max-w-5xl px-4 py-6 md:px-8">
      <h1 className="text-2xl font-bold text-[#0f2a47] dark:text-slate-100">العملاء والديون</h1>

      {customers.length === 0 && (
        <div className="mt-5 rounded-2xl border border-dashed border-slate-300 bg-white p-5">
          <p className="font-bold text-slate-800">لا يوجد عملاء مسجلون بعد</p>
          <p className="mt-1 text-sm leading-6 text-slate-500">يمكنك إضافة العميل هنا عند الحاجة للبيع الآجل. البيع النقدي لا يحتاج إلى تسجيل عميل.</p>
        </div>
      )}
      <section className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {customers.map((customer) => (
          <article key={customer.id} className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-[#0b2035]">
            <h2 className="font-bold">{customer.name}</h2>
            <p className="mt-1 text-sm text-slate-500">{customer.phone || 'بدون هاتف'}</p>
            <p className="mt-3 text-lg font-bold">الرصيد: {formatMoney(customer.balance)}</p>
            <p className="text-sm">حد الدين: {customer.creditLimit ? `${formatMoney(customer.creditLimit)}` : 'غير محدود'}</p>
          </article>
        ))}
      </section>

      <section className="mt-5 rounded-3xl border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-[#0b2035]">
        <h2 className="font-bold">إضافة عميل</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-4">
          <input className="min-h-12 rounded-xl border px-3" placeholder="اسم العميل" value={customerName} onChange={(event) => setCustomerName(event.target.value)} />
          <input className="min-h-12 rounded-xl border px-3" placeholder="رقم الهاتف" value={customerPhone} onChange={(event) => setCustomerPhone(event.target.value)} />
          <input inputMode="numeric" className="min-h-12 rounded-xl border px-3" placeholder="حد الدين (0 بلا حد)" value={creditLimit} onChange={(event) => setCreditLimit(event.target.value)} />
          <button type="button" disabled={savingAction !== null} className="min-h-12 rounded-xl border border-[#e8590c] disabled:cursor-not-allowed disabled:opacity-50" onClick={addCustomer}>{savingAction === 'customer' ? 'جارٍ إضافة العميل...' : 'إضافة عميل'}</button>
        </div>
      </section>

      <section className="mt-5 rounded-3xl border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-[#0b2035]">
        <h2 className="font-bold">تسديد دين</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-5">
          <select className="min-h-12 rounded-xl border px-3" value={partyType} onChange={(event) => { setPartyType(event.target.value as 'customer' | 'supplier'); setPartyId('') }}>
            <option value="customer">عميل</option>
            <option value="supplier">مورد</option>
          </select>
          <select className="min-h-12 rounded-xl border px-3" value={partyId} onChange={(event) => setPartyId(event.target.value)}>
            <option value="">اختر {partyType === 'customer' ? 'العميل' : 'المورد'}</option>
            {parties.map((party) => <option key={party.id} value={party.id}>{party.name} · {formatMoney(party.balance)}</option>)}
          </select>
          <input inputMode="numeric" className="min-h-12 rounded-xl border px-3" placeholder="مبلغ التسديد (ر.ي)" value={amount} onChange={(event) => setAmount(event.target.value)} />
          <select className="min-h-12 rounded-xl border px-3" value={paymentChannel} onChange={(event) => setPaymentChannel(event.target.value)}>
            <option>نقد كاش</option>
            <option>جيب</option>
            <option>جوالي</option>
            <option>تحويل بنكي</option>
          </select>
          <button type="button" disabled={savingAction !== null} className="min-h-12 rounded-xl bg-[#0f2a47] font-bold text-white disabled:cursor-not-allowed disabled:opacity-50" onClick={pay}>{savingAction === 'payment' ? 'جارٍ تسجيل التسديد...' : 'تسديد'}</button>
        </div>

        {selectedParty && (
          <div className="mt-5 flex flex-wrap gap-2">
            <button type="button" className="min-h-11 rounded-xl border px-4" onClick={printStatement}>طباعة كشف الحساب</button>
            {partyType === 'customer' && <button type="button" className="min-h-11 rounded-xl border border-green-400 px-4 text-green-800" onClick={() => void shareStatementPdfWhatsApp()}>إرسال كشف PDF عبر واتساب</button>}
            {partyType === 'customer' && (
              <>
                <button type="button" className="min-h-11 rounded-xl border border-green-400 px-4 text-green-800" onClick={openWhatsApp}>تجهيز رسالة واتساب</button>
                <button type="button" className="min-h-11 rounded-xl border border-slate-300 px-4 text-slate-700" onClick={openSms}>تجهيز رسالة SMS</button>
              </>
            )}
          </div>
        )}

        {selectedDebts.length > 0 && (
          <div className="mt-5 overflow-x-auto">
            <table className="min-w-full text-right text-sm">
              <thead><tr className="border-b"><th>التاريخ</th><th>الأصل</th><th>المتبقي</th><th>الحالة</th></tr></thead>
              <tbody>
                {selectedDebts.map((debt) => (
                  <tr key={debt.id} className="border-b">
                    <td className="p-2">{debt.dateKey}</td>
                    <td className="p-2">{formatMoney(debt.originalAmount)}</td>
                    <td className="p-2">{formatMoney(debt.remainingAmount)}</td>
                    <td className="p-2">{debt.settled ? 'مسدد' : 'مفتوح'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {error && <p className="mt-4 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{error}</p>}
        {success && <p className="mt-4 rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800" role="status">{success}</p>}
      </section>

      {partyType === 'supplier' && (
        <section className="mt-5">
          <h2 className="mb-3 font-bold">ديون الموردين</h2>
          {suppliers.length === 0 ? (
            <p className="rounded-2xl border border-dashed p-5 text-sm text-slate-500">سيظهر الموردون هنا بعد تسجيل فاتورة شراء باسم المورد.</p>
          ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {suppliers.map((supplier) => (
              <article key={supplier.id} className="rounded-2xl border p-4">
                <h3 className="font-bold">{supplier.name}</h3>
                <p className="mt-2">الرصيد: {formatMoney(supplier.balance)}</p>
              </article>
            ))}
          </div>
          )}
        </section>
      )}
    </main>
  )
}
