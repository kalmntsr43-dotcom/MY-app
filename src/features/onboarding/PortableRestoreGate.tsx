import { useRef, useState } from 'react'
import { importPortableBackup, parsePortableBackupText, type PortableBackup } from '../../data/portableBackup'

interface Props {
  onRestored: () => void
  onContinueWithoutRestore: () => void
  onSignOut: () => void
}

export function PortableRestoreGate({ onRestored, onContinueWithoutRestore, onSignOut }: Props) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [preview, setPreview] = useState<PortableBackup | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [success, setSuccess] = useState('')

  async function selectFile(file?: File) {
    setError('')
    setSuccess('')
    setPreview(null)
    if (!file) return
    if (!file.name.toLowerCase().endsWith('.json') && file.type !== 'application/json') {
      setError('اختر ملف النسخة المحمولة بصيغة JSON.')
      return
    }
    if (!file.size || file.size > 100 * 1024 * 1024) {
      setError('الملف فارغ أو يتجاوز الحد المسموح وهو 100 ميجابايت.')
      return
    }
    try {
      setPreview(await parsePortableBackupText(await file.text()))
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر قراءة النسخة؛ تحقق من الملف.')
    }
  }

  async function restore() {
    if (!preview || busy) return
    setBusy(true)
    setError('')
    try {
      const count = await importPortableBackup(preview)
      setSuccess(`تمت استعادة النسخة بأمان. عدد السجلات المستعادة: ${count}.`)
      onRestored()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذرت الاستعادة. لم يتم استبدال أي بيانات.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main dir="rtl" className="flex min-h-screen items-center justify-center bg-[#f3f6f9] px-4 py-8">
      <section className="w-full max-w-xl rounded-3xl border border-slate-200 bg-white p-5 shadow-[0_18px_48px_rgba(15,34,56,0.08)] sm:p-7">
        <div className="mx-auto grid size-14 place-items-center rounded-2xl bg-[#0f2a47] text-2xl font-black text-orange-300">د</div>
        <p className="mt-4 text-center text-sm font-bold text-[#e8590c]">دفتر المحل الذكي</p>
        <h1 className="mt-1 text-center text-2xl font-black text-[#0f2a47]">استعادة بياناتك أو إعداد محل جديد</h1>
        <p className="mt-3 text-sm leading-7 text-slate-600">هذه قاعدة محلية فارغة. يمكنك نقل بيانات جهازك السابق باستعادة نسخة محمولة كاملة، أو المتابعة لإعداد محل جديد.</p>
        <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm leading-6 text-emerald-900">
          الاستعادة متاحة هنا لأن قاعدة الجهاز فارغة فقط. لن نحذف أو نستبدل بيانات موجودة، وتشمل النسخة بيانات المحاسبة والمخزون وعمليات المزامنة المعلقة. عند نقل العمل إلى هذا الجهاز، أوقف استخدام الجهاز المصدر والمزامنة عليه قبل الاستعادة، حتى لا يعمل الجهازان على نفس العمليات بالتوازي.
        </div>
        <div className="mt-5 flex flex-col gap-3">
          <button type="button" onClick={() => fileRef.current?.click()} className="min-h-12 rounded-xl bg-[#0f2a47] px-4 font-bold text-white">اختيار نسخة محمولة للاستعادة</button>
          <input ref={fileRef} type="file" accept=".json,application/json" className="hidden" onChange={(event) => void selectFile(event.target.files?.[0])} />
          {preview && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <p className="font-bold text-slate-800">تم التحقق من سلامة النسخة وبصمتها</p>
              <p className="mt-1 text-sm text-slate-600">تاريخ النسخة: {new Date(preview.exportedAt).toLocaleString('ar-YE')}</p>
              <p className="text-sm text-slate-600">المحلات: {preview.tables.stores.map((row) => String((row as { name?: unknown }).name ?? 'محل')).join('، ')}</p>
              <p className="text-sm text-slate-600">السجلات: {Object.values(preview.tables).reduce((sum, rows) => sum + rows.length, 0)} عبر {Object.keys(preview.tables).length} جدولاً.</p>
              <p className="mt-2 text-xs leading-5 text-amber-800">سيتم الاستيراد إلى قاعدة فارغة فقط. العمليات التي كانت قيد الإرسال ستعود إلى قائمة الانتظار بمفاتيحها الأصلية، وسيُنشأ لها حجز جديد عند بدء المزامنة. لا تغلق التطبيق أثناء الاستعادة.</p>
              <button type="button" disabled={busy} onClick={() => void restore()} className="mt-3 min-h-11 w-full rounded-xl bg-[#e8590c] px-4 font-bold text-white disabled:opacity-50">{busy ? 'جارٍ الاستعادة...' : 'تأكيد استعادة النسخة'}</button>
            </div>
          )}
          {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm leading-6 text-red-700">{error}</p>}
          {success && <p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{success}</p>}
          <button type="button" disabled={busy} onClick={onContinueWithoutRestore} className="min-h-12 rounded-xl border border-slate-300 px-4 font-bold text-[#0f2a47]">المتابعة وإعداد محل جديد / تحميل المحلات السحابية</button>
          <button type="button" onClick={onSignOut} className="min-h-10 text-sm font-semibold text-slate-500">تسجيل الخروج</button>
        </div>
      </section>
    </main>
  )
}
