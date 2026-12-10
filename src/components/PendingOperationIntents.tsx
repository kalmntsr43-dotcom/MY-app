import { useState } from 'react'
import type { OperationIntentRecord } from '../data/db'

interface Props {
  intents: OperationIntentRecord[]
  onDiscard: (intent: OperationIntentRecord) => Promise<void>
}

const labels: Record<string, string> = {
  sale: 'بيع سريع',
  purchase: 'فاتورة شراء',
  payment: 'تسديد دين',
  expense: 'مصروف',
  withdrawal: 'سحب شخصي',
  'sale-return': 'مرتجع بيع',
  'purchase-return': 'مرتجع شراء',
  'sale-cancel': 'إلغاء بيع',
  'purchase-cancel': 'إلغاء شراء',
  'stock-count': 'جرد مخزون',
  'inventory-damage': 'تسجيل تالف',
}

export function PendingOperationIntents({ intents, onDiscard }: Props) {
  const [error, setError] = useState('')
  const [discardingId, setDiscardingId] = useState<string | null>(null)
  async function discard(intent: OperationIntentRecord) {
    if (intent.executionState !== 'needs_review') {
      setError('هذه النية لم تُثبت بعد أن المحاولة المحلية فشلت قبل الحفظ. أعد المحاولة بالمفتاح الأصلي بدلاً من حذفها.')
      return
    }
    if (!window.confirm('سيُسمح بالحذف فقط بعد التأكد آلياً من عدم وجود سجل عملية محلي أو حدث Outbox بهذا المفتاح. هل تريد المتابعة؟')) return
    setError('')
    setDiscardingId(intent.id)
    try {
      await onDiscard(intent)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر حذف النية بأمان')
    } finally {
      setDiscardingId(null)
    }
  }
  if (intents.length === 0) return null
  return (
    <section className="mt-4 rounded-2xl border border-amber-300 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950/30" aria-label="عمليات غير مكتملة">
      <h2 className="font-bold text-amber-950 dark:text-amber-100">توجد عمليات غير مكتملة محفوظة</h2>
      <p className="mt-1 text-sm text-amber-900 dark:text-amber-200">تم العثور على نيات عمليات محفوظة على الجهاز. أعد محاولة النية بالمفتاح الأصلي؛ لا يُتاح حذفها إلا إذا ثبت أن العملية لم تُحفظ محلياً ولم يُنشأ لها حدث مزامنة.</p>
      <ul className="mt-3 space-y-2">
        {intents.map((intent) => (
          <li key={intent.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white/80 p-3 dark:bg-slate-900/60">
            <span className="text-sm font-semibold text-slate-800 dark:text-slate-100">{labels[intent.operationType] ?? intent.operationType} · {new Date(intent.updatedAt).toLocaleString('ar')}</span>
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-500">{intent.executionState === 'needs_review' ? 'فشل محلي مُسجل' : 'حالة غير مؤكدة؛ يلزم إعادة المحاولة'}</span>
              <button type="button" disabled={discardingId === intent.id || intent.executionState !== 'needs_review'} onClick={() => { void discard(intent) }} className="min-h-9 rounded-lg border border-red-300 px-3 text-sm font-bold text-red-700 disabled:cursor-not-allowed disabled:opacity-40 hover:bg-red-50 dark:border-red-800 dark:text-red-300">{discardingId === intent.id ? 'جارٍ التحقق…' : 'حذف بعد التحقق'}</button>
            </div>
          </li>
        ))}
      </ul>
      {error && <p role="alert" className="mt-3 rounded-lg bg-red-100 p-3 text-sm font-semibold text-red-800 dark:bg-red-950/40 dark:text-red-200">{error}</p>}
    </section>
  )
}
