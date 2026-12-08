import { useEffect, useMemo, useState } from 'react'
import { db } from '../../data/db'
import { createCustomer } from '../../domain/contacts'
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
      await createCustomer({
        storeId: store.id,
        name: customerName,
        phone: customerPhone,
        creditLimit: parseIntegerAmount(creditLimit || '0'),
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
    <main className="page-debt mx-auto w-full max-w-6xl px-3 py-5 sm:px-5 md:px-8">
      <header className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div><p className="text-xs font-bold text-[#0B6B65]">إدارة الحسابات والتحصيل</p><h1 className="mt-1 text-3xl font-bold tracking-tight text-[#16324F] dark:text-slate-100">العملاء والديون</h1><p className="mt-2 max-w-xl text-sm leading-7 text-slate-500 dark:text-slate-400">اعرف المستحقات بسرعة، وسجّل التسديد، وتابع التواصل مع العملاء من مساحة واحدة.</p></div>
        <div className="flex items-center gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-xs font-semibold text-slate-600 shadow-sm dark:border-slate-700 dark:bg-[#10243A] dark:text-slate-300"><span className="h-2 w-2 rounded-full bg-[#0B6B65]"/> حسابات العملاء والموردين</div>
      </header>

      {customers.length === 0 && (
        <div className="mt-5 rounded-2xl border border-dashed border-slate-300 bg-white p-5 dark:border-slate-700 dark:bg-[#0b2035]">
          <p className="font-extrabold text-slate-800 dark:text-slate-100">لا يوجد عملاء مسجلون بعد</p>
          <p className="mt-1 text-sm leading-6 text-slate-500 dark:text-slate-400">يمكنك إضافة العميل هنا عند الحاجة للبيع الآجل. البيع النقدي لا يحتاج إلى تسجيل عميل.</p>
        </div>
      )}
      <section className="mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {customers.map((customer) => (
          <article key={customer.id} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-[0_4px_18px_rgba(22,50,79,.045)] transition duration-150 hover:-translate-y-0.5 hover:shadow-md dark:border-slate-700 dark:bg-[#10243A]">
            <h2 className="break-words font-extrabold text-slate-900 dark:text-slate-100">{customer.name}</h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{customer.phone || 'بدون هاتف'}</p>
            <p className="mt-3 mt-3 text-xl font-bold tabular-nums tracking-tight text-[#16324F] dark:text-slate-100">الرصيد: {formatMoney(customer.balance)}</p>
            <p className="text-sm">حد الدين: {customer.creditLimit ? `${formatMoney(customer.creditLimit)}` : 'غير محدود'}</p>
          </article>
        ))}
      </section>

      <section className="mt-6 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6 dark:border-slate-700 dark:bg-[#10243A]">
        <div className="mb-5"><p className="text-xs font-bold text-[#0B6B65]">دليل العملاء</p><h2 className="mt-1 text-lg font-bold text-[#16324F] dark:text-slate-100">إضافة عميل</h2></div>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">أدخل بيانات العميل عند البيع الآجل أو متابعة رصيده.</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-xs font-bold text-slate-600 dark:text-slate-300">اسم العميل
            <input className="mt-1 min-h-12 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm transition focus:border-[#0B6B65] focus:outline-none focus:ring-2 focus:ring-[#0B6B65]/10 dark:border-slate-600 dark:bg-[#0B1D30] dark:text-slate-100" placeholder="مثلاً: أحمد محمد" value={customerName} onChange={(event) => setCustomerName(event.target.value)} />
          </label>
          <label className="text-xs font-bold text-slate-600 dark:text-slate-300">رقم الهاتف
            <input type="tel" className="mt-1 min-h-12 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm transition focus:border-[#0B6B65] focus:outline-none focus:ring-2 focus:ring-[#0B6B65]/10 dark:border-slate-600 dark:bg-[#0B1D30] dark:text-slate-100" placeholder="7XXXXXXXX" value={customerPhone} onChange={(event) => setCustomerPhone(event.target.value)} />
          </label>
          <label className="text-xs font-bold text-slate-600 dark:text-slate-300">حد الدين · ر.ي
            <input inputMode="numeric" className="mt-1 min-h-12 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm transition focus:border-[#0B6B65] focus:outline-none focus:ring-2 focus:ring-[#0B6B65]/10 dark:border-slate-600 dark:bg-[#0B1D30] dark:text-slate-100" placeholder="0 يعني بلا حد" value={creditLimit} onChange={(event) => setCreditLimit(event.target.value)} />
          </label>
          <button type="button" disabled={savingAction !== null} className="min-h-12 rounded-xl bg-[#0B6B65] px-4 font-bold text-white shadow-sm transition hover:bg-[#075B56] disabled:cursor-not-allowed disabled:opacity-50" onClick={addCustomer}>{savingAction === 'customer' ? 'جارٍ إضافة العميل...' : 'إضافة عميل'}</button>
        </div>
      </section>

      <section className="mt-6 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6 dark:border-slate-700 dark:bg-[#10243A]">
        <div className="mb-5"><p className="text-xs font-bold text-[#0B6B65]">تحصيل المستحقات</p><h2 className="mt-1 text-lg font-bold text-[#16324F] dark:text-slate-100">تسجيل تسديد</h2></div>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">اختر العميل أو المورد، ثم أدخل المبلغ وطريقة الدفع.</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <label className="text-xs font-bold text-slate-600 dark:text-slate-300">نوع الحساب
          <select className="mt-1 min-h-12 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm transition focus:border-[#0B6B65] focus:outline-none focus:ring-2 focus:ring-[#0B6B65]/10 dark:border-slate-600 dark:bg-[#0B1D30] dark:text-slate-100" value={partyType} onChange={(event) => { setPartyType(event.target.value as 'customer' | 'supplier'); setPartyId('') }}>
            <option value="customer">عميل</option>
            <option value="supplier">مورد</option>
          </select>
          </label>
          <label className="text-xs font-bold text-slate-600 dark:text-slate-300">العميل أو المورد
          <select className="mt-1 min-h-12 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm transition focus:border-[#0B6B65] focus:outline-none focus:ring-2 focus:ring-[#0B6B65]/10 dark:border-slate-600 dark:bg-[#0B1D30] dark:text-slate-100" value={partyId} onChange={(event) => setPartyId(event.target.value)}>
            <option value="">اختر {partyType === 'customer' ? 'العميل' : 'المورد'}</option>
            {parties.map((party) => <option key={party.id} value={party.id}>{party.name} · {formatMoney(party.balance)}</option>)}
          </select>
          </label>
          <label className="text-xs font-bold text-slate-600 dark:text-slate-300">مبلغ التسديد · ر.ي
          <input inputMode="numeric" className="mt-1 min-h-12 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm transition focus:border-[#0B6B65] focus:outline-none focus:ring-2 focus:ring-[#0B6B65]/10 dark:border-slate-600 dark:bg-[#0B1D30] dark:text-slate-100" placeholder="أدخل المبلغ" value={amount} onChange={(event) => setAmount(event.target.value)} />
          </label>
          <label className="text-xs font-bold text-slate-600 dark:text-slate-300">طريقة الدفع
          <select className="mt-1 min-h-12 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm transition focus:border-[#0B6B65] focus:outline-none focus:ring-2 focus:ring-[#0B6B65]/10 dark:border-slate-600 dark:bg-[#0B1D30] dark:text-slate-100" value={paymentChannel} onChange={(event) => setPaymentChannel(event.target.value)}>
            <option>نقد كاش</option>
            <option>جيب</option>
            <option>جوالي</option>
            <option>تحويل بنكي</option>
          </select>
          </label>
          <button type="button" disabled={savingAction !== null} className="min-h-12 rounded-xl bg-[#0B6B65] font-bold text-white shadow-sm transition hover:bg-[#075B56] disabled:cursor-not-allowed disabled:opacity-50" onClick={pay}>{savingAction === 'payment' ? 'جارٍ تسجيل التسديد...' : 'تسديد'}</button>
        </div>

        {selectedParty && (
          <div className="mt-5 rounded-2xl border border-slate-200 bg-[#F5F7FA] p-4 dark:border-slate-700 dark:bg-[#0B1D30]">
            <p className="mb-2 text-xs font-extrabold text-slate-700 dark:text-slate-200">كشف الحساب والتذكير بالديون</p>
            <div className="flex flex-wrap gap-2">
            <button type="button" className="min-h-11 rounded-xl border px-4" onClick={printStatement}>طباعة كشف الحساب</button>
            {partyType === 'customer' && <button type="button" className="min-h-11 rounded-xl border border-green-400 px-4 text-green-800" onClick={() => void shareStatementPdfWhatsApp()}>إرسال كشف PDF عبر واتساب</button>}
            {partyType === 'customer' && (
              <>
                <button type="button" className="min-h-11 rounded-xl border border-green-400 px-4 text-green-800" onClick={openWhatsApp}>تجهيز رسالة واتساب</button>
                <button type="button" className="min-h-11 rounded-xl border border-slate-300 px-4 text-slate-700" onClick={openSms}>تجهيز رسالة SMS</button>
              </>
            )}
            </div>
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
        {error && <p className="mt-4 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-300/20 dark:bg-red-300/[0.06] dark:text-red-200" role="alert">{error}</p>}
        {success && <p className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:border-emerald-300/20 dark:bg-emerald-300/[0.06] dark:text-emerald-200" role="status">{success}</p>}
      </section>

      {partyType === 'supplier' && (
        <section className="mt-5">
          <div className="mb-3"><p className="text-xs font-bold text-[#0B6B65]">الحسابات التجارية</p><h2 className="mt-1 text-lg font-bold text-[#16324F] dark:text-slate-100">ديون الموردين</h2></div>
          {suppliers.length === 0 ? (
            <p className="rounded-2xl border border-dashed p-5 text-sm text-slate-500">سيظهر الموردون هنا بعد تسجيل فاتورة شراء باسم المورد.</p>
          ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {suppliers.map((supplier) => (
              <article key={supplier.id} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-[#10243A]">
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
