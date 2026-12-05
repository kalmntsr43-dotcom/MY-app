import { useEffect, useState } from 'react'
import { buildStoreReport, type ReportPeriod } from '../../domain/reports'
import type { Store } from '../../domain/types'

interface Props { store: Store }

export function ReportsScreen({ store }: Props) {
  const [period, setPeriod] = useState<ReportPeriod>('today')
  const [report, setReport] = useState<Awaited<ReturnType<typeof buildStoreReport>> | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    setLoading(true)
    buildStoreReport(store.id, period)
      .then(setReport)
      .finally(() => setLoading(false))
  }, [store.id, period])

  const cards = report ? [
    ['المبيعات الصافية', `${report.sales} ريال`],
    ['الداخل للصندوق', `${report.cashIn} ريال`],
    ['المصروفات', `${report.expenses} ريال`],
    ['تكلفة البضاعة', `${report.costOfGoods} ريال`],
    ['خسارة التالف', `${report.damageCost} ريال`],
    ['صافي الربح', `${report.profit} ريال`],
    ['ديون العملاء', `${report.customerDebt} ريال`],
    ['ديون الموردين', `${report.supplierDebt} ريال`],
  ] : []

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-6 md:px-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold text-emerald-950 dark:text-amber-100">التقارير</h1>
        <select className="min-h-12 rounded-2xl border border-slate-300 px-4 dark:border-emerald-700 dark:bg-emerald-900" value={period} onChange={(event) => setPeriod(event.target.value as ReportPeriod)}>
          <option value="today">اليوم</option>
          <option value="week">آخر 7 أيام</option>
          <option value="month">الشهر الحالي</option>
          <option value="year">السنة الحالية</option>
        </select>
      </div>

      {loading ? (
        <p className="mt-6 rounded-2xl border p-6 text-center">جارٍ حساب التقرير...</p>
      ) : report ? (
        <>
          <p className="mt-4 text-sm text-slate-500">الفترة: {report.range.start} إلى {report.range.end}</p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {cards.map(([label, value]) => (
              <article key={label} className="rounded-2xl border border-amber-200/70 bg-white p-4 dark:border-emerald-800 dark:bg-emerald-950">
                <p className="text-sm text-slate-500">{label}</p>
                <p className="mt-2 text-xl font-bold text-emerald-900 dark:text-amber-100">{value}</p>
              </article>
            ))}
          </div>

          <section className="mt-6 rounded-3xl border border-slate-200 bg-white p-5 dark:border-emerald-800 dark:bg-emerald-950">
            <h2 className="font-bold">الكمية المباعة لكل منتج</h2>
            {report.productQuantities.length === 0 ? (
              <p className="mt-4 rounded-xl border border-dashed p-5 text-center text-slate-500">لا توجد مبيعات في هذه الفترة</p>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="min-w-full text-right text-sm">
                  <thead><tr className="border-b"><th className="p-2">المنتج</th><th className="p-2">الكمية الصافية</th></tr></thead>
                  <tbody>
                    {report.productQuantities.map((item) => (
                      <tr key={item.productId} className="border-b"><td className="p-2">{item.name}</td><td className="p-2">{item.quantity}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="mt-4 grid gap-3 sm:grid-cols-3">
            <article className="rounded-2xl border p-4"><p className="text-sm text-slate-500">مبيعات قبل المرتجعات</p><p className="mt-2 font-bold">{report.grossSales} ريال</p></article>
            <article className="rounded-2xl border p-4"><p className="text-sm text-slate-500">المرتجعات</p><p className="mt-2 font-bold">{report.returnedSales} ريال</p></article>
            <article className="rounded-2xl border p-4"><p className="text-sm text-slate-500">الخارج من الصندوق</p><p className="mt-2 font-bold">{report.cashOut} ريال</p></article>
          </section>
        </>
      ) : null}
    </main>
  )
}
