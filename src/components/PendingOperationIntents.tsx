import type { OperationIntentRecord } from '../data/db'

interface Props {
  intents: OperationIntentRecord[]
  onDiscard: (intent: OperationIntentRecord) => void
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
  if (intents.length === 0) return null
  return (
    <section className="mt-4 rounded-2xl border border-amber-300 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950/30" aria-label="عمليات غير مكتملة">
      <h2 className="font-bold text-amber-950 dark:text-amber-100">توجد عمليات غير مكتملة محفوظة</h2>
      <p className="mt-1 text-sm text-amber-900 dark:text-amber-200">تم العثور على هذه المسودات على الجهاز، واستُعيدت أحدث مسودة في النموذج. أكملها أو تجاهل المسودة التي لم تعد تريد تنفيذها.</p>
      <ul className="mt-3 space-y-2">
        {intents.map((intent) => (
          <li key={intent.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white/80 p-3 dark:bg-slate-900/60">
            <span className="text-sm font-semibold text-slate-800 dark:text-slate-100">{labels[intent.operationType] ?? intent.operationType} · {new Date(intent.updatedAt).toLocaleString('ar')}</span>
            <button type="button" onClick={() => { if (window.confirm('هل أنت متأكد أن العملية لم تُسجل بالفعل؟ حذف المفتاح المحلي قد يمنع إعادة محاولة آمنة إذا كانت محاولة سابقة قد نجحت دون وصول التأكيد.')) onDiscard(intent) }} className="min-h-9 rounded-lg border border-red-300 px-3 text-sm font-bold text-red-700 hover:bg-red-50 dark:border-red-800 dark:text-red-300">حذف المسودة المحلية</button>
          </li>
        ))}
      </ul>
    </section>
  )
}
