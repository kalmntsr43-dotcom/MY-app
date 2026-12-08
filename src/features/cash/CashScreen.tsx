import { useEffect, useState } from 'react'
import { db } from '../../data/db'
import { closeDay } from '../../domain/closing'
import { adenDateKey } from '../../domain/ledger'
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
  }
  return labels[type]
}

export function CashScreen({ store }: Props) {
  const [cash, setCash] = useState<CashAccount | null>(null)
  const [movements, setMovements] = useState<CashMovement[]>([])
  const [expenses, setExpenses] = useState<Expense[]>([])
  const [amount, setAmount] = useState('')
  const [category, setCategory] = useState('')
  const [note, setNote] = useState('')
  const [actual, setActual] = useState('')
  const [closeNote, setCloseNote] = useState('')
  const [close, setClose] = useState<DayClose | null>(null)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [savingAction, setSavingAction] = useState<'expense' | 'withdrawal' | 'close' | null>(null)

  async function reload() {
    setCash(await db.cashAccounts.where('storeId').equals(store.id).first() ?? null)
    setMovements(await db.cashMovements.where('storeId').equals(store.id).reverse().sortBy('createdAt'))
    setExpenses(await db.expenses.where('storeId').equals(store.id).reverse().sortBy('createdAt'))
    setClose(await db.dayCloses.where('storeId').equals(store.id).filter((item) => item.dateKey === adenDateKey()).first() ?? null)
  }

  useEffect(() => { void reload() }, [store.id])

  async function addExpense(withdrawal = false) {
    setError('')
    setSuccess('')
    if (savingAction) return
    setSavingAction(withdrawal ? 'withdrawal' : 'expense')
    try {
      const value = parseIntegerAmount(amount)
      if (withdrawal) {
        await createWithdrawal({ storeId: store.id, amount: value, note: note || 'سحب شخصي', idempotencyKey: crypto.randomUUID() })
      } else {
        await createExpense({ storeId: store.id, amount: value, category: category || 'مصروف عام', note, idempotencyKey: crypto.randomUUID() })
      }
      setAmount('')
      setCategory('')
      setNote('')
      setSuccess(withdrawal ? 'تم تسجيل السحب الشخصي' : 'تم تسجيل المصروف')
      await reload()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر حفظ العملية')
    } finally {
      setSavingAction(null)
    }
  }

  async function closeToday() {
    setError('')
    setSuccess('')
    if (savingAction) return
    setSavingAction('close')
    try {
      const result = await closeDay(store.id, parseIntegerAmount(actual || '0'), closeNote)
      setClose(result)
      setSuccess(`تم إقفال اليوم؛ الفرق ${formatMoney(result.difference)}`)
      await reload()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر إقفال اليوم')
    } finally {
      setSavingAction(null)
    }
  }

  return (
    <main className="page-cash mx-auto w-full max-w-6xl px-3 py-5 sm:px-5 md:px-8">
      <h1 className="text-2xl font-black tracking-tight text-[#0f2a47] dark:text-slate-100">الصندوق والمصروفات والسحوبات</h1><p className="mt-1 text-sm text-slate-500 dark:text-slate-400">راقب الرصيد، سجّل المصروفات، وأقفل يومك بمطابقة النقد الفعلي.</p>
      <section className="mt-5 grid gap-3 sm:grid-cols-3">
        <article className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_3px_14px_rgba(15,34,56,0.035)] sm:p-5 dark:border-slate-700 dark:bg-[#0b2035]">
          <p className="text-sm text-slate-500">رصيد الصندوق</p><p className="mt-2 text-2xl font-black tabular-nums text-[#0f2a47] dark:text-slate-100">{formatMoney(cash?.balance ?? 0)}</p>
        </article>
        <article className="rounded-2xl border border-emerald-200 bg-white p-5 shadow-[0_4px_16px_rgba(15,42,71,0.045)] dark:border-slate-700 dark:bg-[#0b2035]">
          <p className="text-sm text-slate-500">الرصيد الافتتاحي</p><p className="mt-2 text-2xl font-black tabular-nums text-[#0f2a47] dark:text-slate-100">{formatMoney(cash?.openingBalance ?? 0)}</p>
        </article>
        <article className="rounded-2xl border border-emerald-200 bg-white p-5 shadow-[0_4px_16px_rgba(15,42,71,0.045)] dark:border-slate-700 dark:bg-[#0b2035]">
          <p className="text-sm text-slate-500">حالة إقفال اليوم</p><p className="mt-2 text-xl font-bold">{close ? 'مقفل' : 'مفتوح'}</p>
        </article>
      </section>

      <section className="mt-5 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_4px_18px_rgba(15,34,56,0.035)] sm:p-5 dark:border-slate-700 dark:bg-[#0b2035]">
        <h2 className="font-bold">مصروف أو سحب شخصي</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-4">
          <input inputMode="numeric" className="min-h-12 rounded-xl border px-3" placeholder="المبلغ" value={amount} onChange={(event) => setAmount(event.target.value)} />
          <input className="min-h-12 rounded-xl border px-3" placeholder="تصنيف المصروف" value={category} onChange={(event) => setCategory(event.target.value)} />
          <input className="min-h-12 rounded-xl border px-3" placeholder="ملاحظة" value={note} onChange={(event) => setNote(event.target.value)} />
          <div className="grid grid-cols-2 gap-2">
            <button type="button" disabled={savingAction !== null} className="min-h-12 rounded-xl border border-amber-300 disabled:cursor-not-allowed disabled:opacity-50" onClick={() => void addExpense(false)}>{savingAction === 'expense' ? 'جارٍ الحفظ...' : 'مصروف'}</button>
            <button type="button" disabled={savingAction !== null} className="min-h-12 rounded-xl border border-red-300 text-red-700 disabled:cursor-not-allowed disabled:opacity-50" onClick={() => void addExpense(true)}>{savingAction === 'withdrawal' ? 'جارٍ الحفظ...' : 'سحب شخصي'}</button>
          </div>
        </div>
      </section>

      <section className="mt-5 rounded-3xl border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-[#0b2035]">
        <h2 className="font-bold">إقفال اليوم بمقارنة الرصيد الفعلي</h2>
        {close ? (
          <p className="mt-3 rounded-xl bg-emerald-50 px-4 py-3">المتوقع {formatMoney(close.expectedCash)} · الفعلي {formatMoney(close.actualCash)} · الفرق {formatMoney(close.difference)}</p>
        ) : (
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            <input inputMode="numeric" className="min-h-12 rounded-xl border px-3" placeholder="الرصيد الفعلي العددي" value={actual} onChange={(event) => setActual(event.target.value)} />
            <input className="min-h-12 rounded-xl border px-3" placeholder="ملاحظة الإقفال" value={closeNote} onChange={(event) => setCloseNote(event.target.value)} />
            <button type="button" disabled={savingAction !== null} className="min-h-12 rounded-xl bg-[#0f2a47] font-bold text-white disabled:cursor-not-allowed disabled:opacity-50" onClick={closeToday}>{savingAction === 'close' ? 'جارٍ إقفال اليوم...' : 'إقفال اليوم'}</button>
          </div>
        )}
      </section>

      {error && <p className="mt-4 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{error}</p>}
      {success && <p className="mt-4 rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800" role="status">{success}</p>}

      <section className="mt-6">
        <h2 className="mb-3 font-bold">حركات الصندوق</h2>
        {movements.length === 0 ? (
          <p className="rounded-2xl border border-dashed p-6 text-center text-sm leading-6 text-slate-500">لم تُسجل حركات بعد. ستظهر هنا المبيعات النقدية والمشتريات والمصروفات والتسديدات والسحوبات.</p>
        ) : movements.map((movement) => (
          <article key={movement.id} className="mb-2 rounded-xl border border-slate-200/80 bg-white p-3 dark:border-slate-700 dark:bg-[#0b2035]">
            <div className="flex justify-between"><span>{movement.description}</span><span>{movement.direction === 'in' ? '+' : '-'}{formatMoney(movement.amount)}</span></div>
            <p className="mt-1 text-xs text-slate-500">{movement.dateKey} · {cashMovementLabel(movement.type)}</p>
          </article>
        ))}
      </section>

      {expenses.length > 0 && (
        <section className="mt-6">
          <h2 className="mb-3 font-bold">المصروفات المسجلة</h2>
          {expenses.map((expense) => (
            <article key={expense.id} className="mb-2 rounded-xl border border-slate-200/80 bg-white p-3 dark:border-slate-700 dark:bg-[#0b2035]"><span>{expense.category}</span><strong className="mr-3">{formatMoney(expense.amount)}</strong></article>
          ))}
        </section>
      )}
    </main>
  )
}
