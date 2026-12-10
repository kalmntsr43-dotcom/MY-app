import { useEffect, useRef, useState } from 'react'
import { db } from '../../data/db'
import { createBackup, importBackup, validateBackup, type BackupPayload } from '../../domain/backup'
import type { Store } from '../../domain/types'
import { SettingsOverview } from './SettingsOverview'
import { DEBT_REMINDER_DEFAULT_TEMPLATE, buildDebtReminderMessage, saveDebtReminderTemplate, getDebtReminderTemplate, validateDebtReminderTemplate } from '../../domain/debtReminderTemplate'

interface Props {
  store: Store
  onStoreChange: (store: Store) => void
}

export function SettingsScreen({ store, onStoreChange }: Props) {
  const [stores, setStores] = useState<Store[]>([])
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [preview, setPreview] = useState<BackupPayload | null>(null)
  const [persistentStorage, setPersistentStorage] = useState(false)
  const [backupReminder, setBackupReminder] = useState(false)
  const [pendingBackupConfirmation, setPendingBackupConfirmation] = useState(false)
  const [expiryAlertDays, setExpiryAlertDays] = useState(String(store.expiryAlertDays ?? 30))
  const [debtReminderTemplate, setDebtReminderTemplate] = useState('')
  const [templateError, setTemplateError] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  async function reload() {
    setStores((await db.stores.toArray()).filter((item) => item.onboardingCompleted === true))
  }

  useEffect(() => {
    void reload()
    setDebtReminderTemplate(getDebtReminderTemplate(store.id))
    setExpiryAlertDays(String(store.expiryAlertDays ?? 30))
    if (navigator.storage?.persisted) {
      void navigator.storage.persisted().then(setPersistentStorage)
    }
    const lastBackup = localStorage.getItem(`last-backup-date:${store.id}`)
    if (!lastBackup) {
      setBackupReminder(true)
    } else {
      const elapsed = Date.now() - new Date(lastBackup).getTime()
      setBackupReminder(elapsed > 7 * 24 * 60 * 60 * 1000)
    }
  }, [store.id])

  async function switchStore(next: Store) {
    setDebtReminderTemplate(getDebtReminderTemplate(next.id))
    setExpiryAlertDays(String(next.expiryAlertDays ?? 30))
    setTemplateError('')
    onStoreChange(next)
  }

  function saveReminderTemplate() {
    const validationError = validateDebtReminderTemplate(debtReminderTemplate)
    if (validationError) {
      setTemplateError(validationError)
      return
    }
    try {
      saveDebtReminderTemplate(store.id, debtReminderTemplate)
      setTemplateError('')
      setSuccess('تم حفظ نص تذكير الديون لهذا المحل على هذا الجهاز')
      setError('')
    } catch (caught) {
      setTemplateError(caught instanceof Error ? caught.message : 'تعذر حفظ نص التذكير')
    }
  }

  async function requestPersistentStorage() {
    setError('')
    setSuccess('')
    try {
      if (!navigator.storage?.persist) throw new Error('متصفحك لا يدعم طلب التخزين الدائم')
      const granted = await navigator.storage.persist()
      setPersistentStorage(granted)
      setSuccess(granted ? 'تم تفعيل التخزين الدائم للبيانات' : 'لم يؤكد المتصفح التخزين الدائم')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر طلب التخزين الدائم')
    }
  }

  async function exportBackup() {
    setError('')
    setSuccess('')
    setPendingBackupConfirmation(false)
    try {
      const payload = await createBackup()
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      const localDate = new Date()
      const dateStamp = `${localDate.getFullYear()}-${String(localDate.getMonth() + 1).padStart(2, "0")}-${String(localDate.getDate()).padStart(2, "0")}`
      link.download = `daftar-backup-${dateStamp}.json`
      link.style.display = 'none'
      document.body.appendChild(link)
      link.click()
      link.remove()
      // Keep the object URL alive long enough for mobile browsers to begin the download.
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
      setPendingBackupConfirmation(true)
      const storeCount = payload.tables.stores.length
      const recordCount = Object.values(payload.tables).reduce((total, rows) => total + rows.length, 0)
      setSuccess(`بدأ تجهيز النسخة للتنزيل: ${storeCount} محل و${recordCount} سجل. لم نعتبر النسخة محفوظة بعد؛ أكد حفظ الملف خارج الهاتف بعد اكتمال التنزيل.`)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر تصدير النسخة')
    }
  }

  async function readBackup(file: File) {
    setError('')
    setSuccess('')
    setPreview(null)
    if (file.size === 0) {
      setError('ملف النسخة فارغ.')
      return
    }
    if (file.size > 25 * 1024 * 1024) {
      setError('حجم ملف النسخة يتجاوز 25 ميجابايت. اختر ملفاً أصغر أو اطلب المساعدة لتقسيم النسخة.')
      return
    }
    if (!file.name.toLowerCase().endsWith('.json') && file.type !== 'application/json') {
      setError('اختر ملف نسخة احتياطية بصيغة JSON.')
      return
    }
    try {
      const text = await file.text()
      const parsed: unknown = JSON.parse(text)
      const result = validateBackup(parsed)
      if (!result.valid) {
        setError(result.message)
        return
      }
      setPreview(result.payload ?? null)
    } catch {
      setError('الملف غير صالح؛ يجب أن يكون JSON صحيحاً')
    }
  }

  async function confirmImport() {
    if (!preview) return
    setError('')
    setSuccess('')
    try {
      const count = await importBackup(preview)
      setPreview(null)
      if (fileRef.current) fileRef.current.value = ''
      setSuccess(`تم استيراد النسخة، وعدد السجلات: ${count}`)
      const restoredStores = (await db.stores.toArray()).filter((item) => item.onboardingCompleted === true)
      const active = restoredStores.find((item) => item.id === store.id) ?? restoredStores[0]
      if (active) onStoreChange(active)
      await reload()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر استيراد النسخة')
    }
  }

  return (
    <main className="page-settings mx-auto w-full max-w-6xl px-3 py-5 sm:px-5 md:px-8">
      <header className="rounded-[1.6rem] border border-slate-200/80 bg-white p-5 shadow-[0_12px_32px_rgba(16,36,58,0.045)] sm:p-6 dark:border-slate-700 dark:bg-[#0b2035]"><p className="text-xs font-extrabold tracking-wide text-[#0B6B65] dark:text-teal-300">التحكم في المحل</p><h1 className="mt-1 text-2xl font-black tracking-tight text-[#16324F] dark:text-slate-100 sm:text-[1.75rem]">الإعدادات</h1><p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500 dark:text-slate-400">إدارة المحلات ورسائل التذكير والنسخ الاحتياطي وحماية البيانات.</p></header>

      <SettingsOverview storeName={store.name} role={store.role} />

      {(error || success) && <div className="settings-feedback mt-4 space-y-2" aria-live="polite" aria-atomic="true">
        {error && <p className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold leading-6 text-red-800" role="alert">{error}</p>}
        {success && <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold leading-6 text-emerald-800" role="status">{success}</p>}
      </div>}

      <section className="mt-5 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_10px_28px_rgba(16,36,58,0.04)] sm:p-6 dark:border-slate-700 dark:bg-[#0b2035]">
        <h2 id="settings-store" className="scroll-mt-28 font-bold">المحل الحالي</h2>
        <p className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm leading-6 text-amber-900">إدارة المحلات والأدوار السحابية قيد الاستكمال. أزلنا مؤقتاً أدوات التغيير المحلية التي كانت توحي بأنها تغيّر صلاحيات الحساب أو تنشئ محلاً متزامناً، بينما كانت تحفظ على هذا الجهاز فقط.</p>
        <p className="mt-3 text-lg font-bold">{store.name}</p>
        <p className="mt-1 text-sm text-slate-500">الدور الحالي: {store.role === 'owner' ? 'مالك' : store.role === 'manager' ? 'مدير' : 'كاشير'}</p>
        <div className="mt-4">
          <label className="block text-sm font-semibold text-slate-700">التبديل بين المحلات المحفوظة على هذا الجهاز</label>
          <select className="mt-2 min-h-12 w-full rounded-xl border border-slate-300 bg-white px-3 transition focus:border-teal-600 focus:ring-4 focus:ring-teal-500/10 dark:border-slate-700 dark:bg-[#102b45]" value={store.id} onChange={(event) => {
            const next = stores.find((item) => item.id === event.target.value)
            if (next) void switchStore(next)
          }}>
            {stores.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </div>
      </section>

      <section className="mt-5 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_10px_28px_rgba(16,36,58,0.04)] sm:p-6 dark:border-slate-700 dark:bg-[#0b2035]">
        <h2 id="settings-expiry" className="scroll-mt-28 font-bold">تنبيهات انتهاء الصلاحية</h2>
        <p className="mt-2 text-sm leading-6 text-slate-500">حدد قبل كم يوماً من تاريخ الانتهاء تريد ظهور التنبيه. يمكن تعديل المهلة في أي وقت، والإعداد مستقل لكل محل على هذا الجهاز.</p>
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <label className="min-w-[180px] flex-1 text-sm font-semibold">
            مهلة التنبيه قبل الانتهاء (بالأيام)
            <input
              type="number"
              min="1"
              max="365"
              step="1"
              inputMode="numeric"
              value={expiryAlertDays}
              onChange={(event) => setExpiryAlertDays(event.target.value)}
              className="mt-2 min-h-12 w-full rounded-xl border border-slate-300 bg-white px-3 dark:border-slate-700 dark:bg-[#102b45]"
            />
          </label>
          <button type="button" className="min-h-12 rounded-xl bg-[#0B6B65] px-5 font-bold text-white" onClick={async () => {
            const days = Number(expiryAlertDays)
            if (!Number.isInteger(days) || days < 1 || days > 365) {
              setError('اختر مهلة صحيحة من يوم واحد إلى 365 يوماً.')
              setSuccess('')
              return
            }
            try {
              const updated = { ...store, expiryAlertDays: days, updatedAt: new Date().toISOString() }
              await db.stores.update(store.id, { expiryAlertDays: days, updatedAt: updated.updatedAt })
              onStoreChange(updated)
              setError('')
              setSuccess(`تم حفظ تنبيه انتهاء الصلاحية قبل ${days} يوماً لهذا المحل.`)
            } catch (caught) {
              setError(caught instanceof Error ? caught.message : 'تعذر حفظ مهلة التنبيه.')
              setSuccess('')
            }
          }}>حفظ المهلة</button>
        </div>
        <p className="mt-2 text-xs text-slate-500">الحد المسموح: من يوم إلى 365 يوماً. القيمة الافتراضية 30 يوماً.</p>
      </section>

      <section className="mt-5 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_10px_28px_rgba(16,36,58,0.04)] sm:p-6 dark:border-slate-700 dark:bg-[#0b2035]">
        <h2 id="settings-debts" className="scroll-mt-28 font-bold">رسائل تذكير الديون</h2>
        <p className="mt-2 text-sm leading-6 text-slate-500">اكتب أسلوب الرسالة الذي يناسبك. سيستخدم النص عند تجهيز تذكير واتساب أو SMS مع إدراج بيانات العميل والمحل والمبلغ. يُحفظ القالب على هذا الجهاز فقط ولا ينتقل تلقائياً إلى أجهزتك الأخرى.</p>
        <div className="mt-3 rounded-xl border border-slate-200/80 bg-slate-50/80 p-3 text-sm leading-7 text-slate-700">
          <p className="font-bold">قواعد ثابتة لا تحذفها من النص:</p>
          <ul className="mt-1 list-inside list-disc">
            <li><code>{'{customerName}'}</code> اسم العميل</li>
            <li><code>{'{storeName}'}</code> اسم المحل</li>
            <li><code>{'{balance}'}</code> المبلغ المستحق</li>
          </ul>
          <p className="mt-1 text-xs text-slate-500">يمكنك تغيير التحية وطريقة الكلام، لكن هذه المتغيرات تبقى ضرورية حتى لا تُرسل رسالة ناقصة.</p>
        </div>
        <textarea
          className="mt-3 min-h-32 w-full rounded-xl border border-slate-300 p-3 text-sm leading-7 dark:border-slate-600 dark:bg-[#102b45]"
          value={debtReminderTemplate}
          onChange={(event) => { setDebtReminderTemplate(event.target.value); setTemplateError('') }}
          aria-label="نص تذكير الديون"
          placeholder={DEBT_REMINDER_DEFAULT_TEMPLATE}
        />
        {templateError && <p className="mt-2 text-sm text-red-700" role="alert">{templateError}</p>}
        <div className="mt-3 rounded-xl border border-slate-200/80 bg-slate-50/80 p-3">
          <p className="text-xs font-bold text-slate-500">معاينة شكل الرسالة</p>
          <p className="mt-2 whitespace-pre-wrap text-sm leading-7 text-slate-800">{buildDebtReminderMessage(debtReminderTemplate || DEBT_REMINDER_DEFAULT_TEMPLATE, { customerName: 'أحمد', storeName: store.name, balance: '5,000 ر.ي' })}</p>
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className="min-h-11 rounded-xl bg-[#0B6B65] px-5 font-bold text-white shadow-sm transition hover:bg-[#095a55]" onClick={saveReminderTemplate}>حفظ نص التذكير</button>
          <button type="button" className="min-h-11 rounded-xl border border-slate-300 px-4 font-bold text-[#0f2a47] transition hover:border-[#e8590c] hover:bg-orange-50" onClick={() => {
            setDebtReminderTemplate(DEBT_REMINDER_DEFAULT_TEMPLATE)
            saveDebtReminderTemplate(store.id, DEBT_REMINDER_DEFAULT_TEMPLATE)
            setTemplateError('')
            setSuccess('تمت استعادة رسالة التذكير الافتراضية وحفظها لهذا المحل')
            setError('')
          }}>استعادة رسالة «السلام عليكم» الافتراضية</button>
        </div>
      </section>

      <section className="mt-5 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_10px_28px_rgba(16,36,58,0.04)] sm:p-6 dark:border-slate-700 dark:bg-[#0b2035]">
        <h2 id="settings-backup" className="scroll-mt-28 font-bold">النسخ الاحتياطي</h2>
        {backupReminder && (
          <p className="mt-3 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            تذكير: يُفضل عمل نسخة احتياطية الآن وحفظها خارج المتصفح.
          </p>
        )}
        <p className="mt-2 text-sm text-slate-500">صدّر نسخة JSON دورية، ثم احفظها خارج المتصفح. الاستيراد يستبدل جميع بيانات المحلات المحفوظة على هذا الجهاز بالنسخة المختارة، وليس المحل الحالي فقط.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" className="min-h-12 rounded-xl bg-[#0B6B65] px-5 font-bold text-white shadow-sm transition hover:bg-[#095a55]" onClick={exportBackup}>تصدير النسخة الاحتياطية</button>
          <label className="flex min-h-12 items-center rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700 dark:border-slate-700 dark:bg-[#102b45]">
            <span className="ml-3">اختيار ملف نسخة للاستيراد</span>
            <input ref={fileRef} className="min-w-0 flex-1 text-xs" aria-label="اختيار ملف نسخة احتياطية بصيغة JSON" type="file" accept=".json,application/json" onChange={(event) => {
              const file = event.target.files?.[0]
              if (file) void readBackup(file)
            }} />
          </label>
        </div>
        {pendingBackupConfirmation && (
          <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3 dark:border-amber-900 dark:bg-amber-950/30">
            <p className="text-sm font-bold text-amber-950 dark:text-amber-100">هل اكتمل تنزيل الملف وحفظته خارج المتصفح؟</p>
            <p className="mt-1 text-xs leading-5 text-amber-900 dark:text-amber-200">لا نعرف من المتصفح وحده إن كان الملف وصل فعلاً إلى التنزيلات أو نُقل إلى مكان آمن. لا نحدّث تذكير النسخ قبل تأكيدك.</p>
            <button type="button" className="mt-3 min-h-11 rounded-xl bg-[#0B6B65] px-4 text-sm font-bold text-white" onClick={() => {
              localStorage.setItem(`last-backup-date:${store.id}`, new Date().toISOString())
              setBackupReminder(false)
              setPendingBackupConfirmation(false)
              setSuccess('تم تسجيل تأكيدك بأن النسخة حُفظت خارج المتصفح. احتفظ بها في مكان آمن.')
              setError('')
            }}>نعم، حفظت النسخة خارج الهاتف</button>
          </div>
        )}

        {preview && (
          <div className="mt-4 rounded-2xl border border-amber-300 bg-amber-50 p-4">
            <p className="font-bold">معاينة النسخة</p>
            <p className="mt-1 text-sm">الإصدار: {preview.schemaVersion} · تاريخ التصدير: {preview.exportedAt}</p>
            <p className="mt-1 text-sm">المحلات داخل النسخة: {preview.tables.stores.map((item) => String((item as { name?: unknown }).name ?? 'محل دون اسم')).join('، ') || 'لا توجد محلات'}</p>
            <p className="mt-1 text-sm">عدد السجلات: {Object.values(preview.tables).reduce((total, rows) => total + rows.length, 0)} · عدد الجداول: {Object.keys(preview.tables).length}</p>
            <p className="mt-2 text-sm font-semibold text-red-800">تنبيه نهائي: سيؤدي التأكيد إلى استبدال بيانات جميع المحلات الحالية على هذا الجهاز. صدّر نسخة من بياناتك الحالية أولاً إذا كنت تحتاج الاحتفاظ بها.</p>
            <button type="button" className="mt-3 min-h-11 rounded-xl border border-red-300 px-4 text-red-700" onClick={confirmImport}>أؤكد استبدال جميع البيانات واستيراد النسخة</button>
          </div>
        )}
      </section>

      <section className="mt-5 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_10px_28px_rgba(16,36,58,0.04)] sm:p-6 dark:border-slate-700 dark:bg-[#0b2035]">
        <h2 id="settings-storage" className="scroll-mt-28 font-bold">ثبات التخزين على الجهاز</h2>
        <p className="mt-2 text-sm leading-6 text-slate-500">هذا الطلب يقلل احتمال أن يحذف المتصفح بيانات التطبيق تلقائياً عند ضغط مساحة التخزين، لكنه لا يغني عن النسخ الاحتياطي ولا يضمن بقاء البيانات. احتفظ بنسخة خارج الهاتف بانتظام.</p>
        <p className="mt-2 text-sm text-slate-500">
          الحالة: {persistentStorage ? 'التخزين الدائم مفعل' : 'التخزين غير مؤكد كدائم'}
        </p>
        <button
          type="button"
          disabled={persistentStorage}
          className="mt-3 min-h-12 rounded-xl border border-[#e8590c] px-5 disabled:opacity-40"
          onClick={requestPersistentStorage}
        >
          طلب التخزين الدائم
        </button>
      </section>

    </main>
  )
}
