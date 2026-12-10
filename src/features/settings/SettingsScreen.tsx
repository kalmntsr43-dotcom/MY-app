import { useEffect, useRef, useState } from 'react'
import { db } from '../../data/db'
import { createPortableBackup } from '../../data/portableBackup'
import { createBackup, importBackup, validateBackup, type BackupPayload } from '../../domain/backup'
import type { Role, Store } from '../../domain/types'
import { DEBT_REMINDER_DEFAULT_TEMPLATE, buildDebtReminderMessage, saveDebtReminderTemplate, getDebtReminderTemplate, validateDebtReminderTemplate } from '../../domain/debtReminderTemplate'

interface Props {
  store: Store
  onStoreChange: (store: Store) => void
}

export function SettingsScreen({ store, onStoreChange }: Props) {
  const [stores, setStores] = useState<Store[]>([])
  const [role, setRole] = useState<Role>(store.role)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [preview, setPreview] = useState<BackupPayload | null>(null)
  const [newStoreName, setNewStoreName] = useState('')
  const [persistentStorage, setPersistentStorage] = useState(false)
  const [backupReminder, setBackupReminder] = useState(false)
  const [debtReminderTemplate, setDebtReminderTemplate] = useState('')
  const [templateError, setTemplateError] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  async function reload() {
    setStores((await db.stores.toArray()).filter((item) => item.onboardingCompleted === true))
  }

  useEffect(() => {
    void reload()
    setDebtReminderTemplate(getDebtReminderTemplate(store.id))
    if (navigator.storage?.persisted) {
      void navigator.storage.persisted().then(setPersistentStorage)
    }
    const lastBackup = localStorage.getItem('last-backup-date')
    if (!lastBackup) {
      setBackupReminder(true)
    } else {
      const elapsed = Date.now() - new Date(lastBackup).getTime()
      setBackupReminder(elapsed > 7 * 24 * 60 * 60 * 1000)
    }
  }, [store.id])

  async function switchStore(next: Store) {
    setRole(next.role)
    setDebtReminderTemplate(getDebtReminderTemplate(next.id))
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

  async function setRoleForStore(nextRole: Role) {
    const updated = { ...store, role: nextRole, updatedAt: new Date().toISOString() }
    await db.stores.put(updated)
    setRole(nextRole)
    onStoreChange(updated)
  }

  async function addStore() {
    setError('')
    setSuccess('')
    if (!newStoreName.trim()) {
      setError('يرجى إدخال اسم المحل')
      return
    }
    const timestamp = new Date().toISOString()
    const next: Store = {
      id: crypto.randomUUID(),
      storeId: '',
      name: newStoreName.trim(),
      activity: store.activity,
      role: 'owner',
      preventNegativeStock: true,
      onboardingCompleted: true,
      createdAt: timestamp,
      updatedAt: timestamp,
    }
    next.storeId = next.id
    await db.stores.put(next)
    setNewStoreName('')
    setSuccess(`تم إنشاء المحل ${next.name}`)
    await reload()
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

  async function exportLegacyBackup() {
    setError('')
    setSuccess('')
    try {
      const payload = await createBackup()
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `daftar-backup-${new Date().toISOString().slice(0, 10)}.json`
      link.style.display = 'none'
      document.body.appendChild(link)
      link.click()
      link.remove()
      // Keep the object URL alive long enough for mobile browsers to begin the download.
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
      localStorage.setItem('last-backup-date', new Date().toISOString())
      setBackupReminder(false)
      setSuccess('تم تجهيز النسخة الاحتياطية للتنزيل')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر تصدير النسخة')
    }
  }

  async function exportPortableBackup() {
    setError('')
    setSuccess('')
    try {
      const payload = await createPortableBackup()
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `daftar-portable-backup-v${payload.schemaVersion}-${new Date().toISOString().slice(0, 10)}.json`
      link.style.display = 'none'
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
      localStorage.setItem('last-backup-date', new Date().toISOString())
      setBackupReminder(false)
      setSuccess('تم تصدير النسخة المحمولة الكاملة، بما فيها بيانات المزامنة والعمليات التي لم تُرفع بعد.')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر تصدير النسخة المحمولة.')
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

      <section className="mt-5 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_10px_28px_rgba(16,36,58,0.04)] sm:p-6 dark:border-slate-700 dark:bg-[#0b2035]">
        <h2 className="font-bold">المحل الحالي</h2>
        <p className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm leading-6 text-amber-900">تنبيه: تبديل الدور وإنشاء محل من هذه الشاشة يُحفظان محلياً على هذا الجهاز فقط حالياً. لا يمثل ذلك صلاحيات حساب آمنة أو إنشاء محل سحابي.</p>
        <p className="mt-2 text-lg">{store.name}</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <select className="min-h-12 rounded-xl border border-slate-300 bg-white px-3 transition focus:border-teal-600 focus:ring-4 focus:ring-teal-500/10 dark:border-slate-700 dark:bg-[#102b45]" value={store.id} onChange={(event) => {
            const next = stores.find((item) => item.id === event.target.value)
            if (next) void switchStore(next)
          }}>
            {stores.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
          <label className="block text-sm font-semibold text-slate-700">الدور المحلي الحالي (للمعاينة فقط)
          <select className="mt-1 min-h-12 w-full rounded-xl border px-3" value={role} onChange={(event) => void setRoleForStore(event.target.value as Role)}>
            <option value="owner">مالك</option>
            <option value="manager">مدير</option>
            <option value="cashier">كاشير</option>
          </select>
          </label>
        </div>
        <div className="mt-4 flex gap-2">
          <input className="min-h-12 flex-1 rounded-xl border px-3" placeholder="اسم محل محلي جديد" value={newStoreName} onChange={(event) => setNewStoreName(event.target.value)} />
          <button type="button" className="min-h-12 rounded-xl border border-teal-200 bg-white px-4 font-bold text-[#0B6B65] shadow-sm transition hover:bg-teal-50 dark:border-teal-300/20 dark:bg-[#102a40] dark:text-teal-200" onClick={addStore}>إنشاء محل محلي</button>
        </div>
      </section>

      <section className="mt-5 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_10px_28px_rgba(16,36,58,0.04)] sm:p-6 dark:border-slate-700 dark:bg-[#0b2035]">
        <h2 className="font-bold">رسائل تذكير الديون</h2>
        <p className="mt-2 text-sm leading-6 text-slate-500">اكتب أسلوب الرسالة الذي يناسبك. سيستخدم النص نفسه عند تجهيز تذكير واتساب أو SMS، مع إدراج بيانات العميل والمحل والمبلغ تلقائياً.</p>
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
        <h2 className="font-bold">النسخ الاحتياطي</h2>
        {backupReminder && (
          <p className="mt-3 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            تذكير: يُفضل عمل نسخة احتياطية الآن وحفظها خارج المتصفح.
          </p>
        )}
        <p className="mt-2 text-sm leading-6 text-slate-500">النسخة المحمولة الجديدة تشمل جميع جداول الجهاز، بما فيها متغيرات المنتجات والموظفون وعمليات المزامنة المعلقة. احفظ الملف خارج الهاتف وفي مكان آمن. عند نقله لجهاز بديل، أوقف العمل والمزامنة على الجهاز المصدر قبل استعادة النسخة لتجنب تشغيل نفس العمليات من جهازين.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" className="min-h-12 rounded-xl bg-[#0B6B65] px-5 font-bold text-white shadow-sm transition hover:bg-[#095a55]" onClick={exportPortableBackup}>تصدير النسخة المحمولة الكاملة</button>
        </div>
        <div className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-3">
          <p className="text-sm font-bold text-amber-900">المسار القديم — للتوافق فقط</p>
          <p className="mt-1 text-xs leading-6 text-amber-900">نسخة JSON القديمة لا تشمل متغيرات المنتجات أو الموظفين أو جداول المزامنة، ولا تصلح وحدها لنقل الجهاز بأمان. لا تستخدمها بديلاً عن النسخة المحمولة الجديدة. استيرادها يبقى متاحاً للتوافق مع الملفات القديمة فقط.</p>
          <button type="button" className="mt-3 min-h-10 rounded-lg border border-amber-400 bg-white px-4 text-sm font-bold text-amber-900" onClick={exportLegacyBackup}>تصدير النسخة القديمة (توافق فقط)</button>
        </div>
        <p className="mt-4 text-sm font-bold text-slate-700">استيراد نسخة قديمة (schemaVersion 2)</p>
        <p className="mt-1 text-xs leading-5 text-slate-500">هذا المسار القديم لا يستعيد بيانات المزامنة، ويجب عدم استخدامه لنقل جهاز يحتوي على عمليات معلقة.</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <input ref={fileRef} type="file" accept=".json,application/json" onChange={(event) => {
            const file = event.target.files?.[0]
            if (file) void readBackup(file)
          }} />
        </div>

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
        <h2 className="font-bold">حماية تخزين البيانات</h2>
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

      {error && <p className="mt-4 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{error}</p>}
      {success && <p className="mt-4 rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{success}</p>}
    </main>
  )
}
