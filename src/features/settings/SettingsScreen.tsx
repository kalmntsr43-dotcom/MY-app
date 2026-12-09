import { useEffect, useRef, useState } from 'react'
import { db } from '../../data/db'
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
  const [importAcknowledged, setImportAcknowledged] = useState(false)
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

  async function exportBackup() {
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

  async function readBackup(file: File) {
    setError('')
    setSuccess('')
    setPreview(null)
    setImportAcknowledged(false)
    if (fileRef.current) fileRef.current.value = ''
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
      setImportAcknowledged(false)
    } catch {
      setError('الملف غير صالح؛ يجب أن يكون JSON صحيحاً')
    }
  }

  async function confirmImport() {
    if (!preview || !importAcknowledged) return
    setError('')
    setSuccess('')
    try {
      const count = await importBackup(preview)
      setPreview(null)
      setImportAcknowledged(false)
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
      <header className="rounded-[1.6rem] border border-slate-200/80 bg-white p-5 shadow-[0_12px_32px_rgba(16,36,58,0.045)] sm:p-6 dark:border-slate-700 dark:bg-[#0b2035]"><p className="text-xs font-extrabold tracking-wide text-[#C94D0B]">مركز التحكم</p><h1 className="mt-1 text-2xl font-black tracking-tight text-[#0F2A47] dark:text-slate-100 sm:text-[1.75rem]">الإعدادات</h1><p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500 dark:text-slate-400">إعدادات المحل اليومية منفصلة عن حسابات الموظفين وإجراءات حماية البيانات الحساسة.</p></header>
      <nav aria-label="أقسام الإعدادات" className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {[
          ['#shop-settings', 'المحل'],
          ['#staff-access', 'الموظفون والصلاحيات'],
          ['#daily-reminders', 'التذكيرات'],
          ['#backup-center', 'النسخ والاستيراد'],
          ['#data-protection', 'حماية البيانات'],
        ].map(([href, label]) => <a key={href} href={href} className="flex min-h-12 items-center justify-center rounded-xl border border-slate-200 bg-white px-3 text-center text-xs font-bold text-[#0F2A47] transition hover:border-[#C94D0B] hover:bg-orange-50 sm:text-sm">{label}</a>)}
      </nav>

      <section id="shop-settings" className="mt-5 scroll-mt-24 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_10px_28px_rgba(16,36,58,0.04)] sm:p-6 dark:border-slate-700 dark:bg-[#0b2035]">
        <div><p className="text-xs font-bold text-[#C94D0B]">إعدادات المحل</p><h2 className="mt-1 text-lg font-black text-[#0F2A47]">المحل الحالي والمحلات على هذا الجهاز</h2></div>
        <p className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm leading-6 text-amber-900">تنبيه: اختيار المحل وإنشاء محل من هذه الشاشة عمليات محلية على هذا الجهاز. لا تنشئ حساباً سحابياً ولا تمنح عضوية لمستخدم آخر.</p>
        <p className="mt-2 text-lg">{store.name}</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <select className="min-h-12 rounded-xl border border-slate-300 bg-white px-3 transition focus:border-[#C94D0B] focus:ring-4 focus:ring-orange-500/10 dark:border-slate-700 dark:bg-[#102b45]" value={store.id} onChange={(event) => {
            const next = stores.find((item) => item.id === event.target.value)
            if (next) void switchStore(next)
          }}>
            {stores.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
          <label className="block text-sm font-semibold text-slate-700">الدور المحلي لهذا المحل (يؤثر في عرض الواجهة فقط؛ ليس حساب موظف أو صلاحية خادمية)
          <select className="mt-1 min-h-12 w-full rounded-xl border px-3" value={role} onChange={(event) => void setRoleForStore(event.target.value as Role)}>
            <option value="owner">مالك</option>
            <option value="manager">مدير</option>
            <option value="cashier">كاشير</option>
          </select>
          <span className="mt-1 block text-xs leading-5 text-slate-500">يُحفظ هذا الدور في سجل المحل المحلي وقد يغيّر الشاشات الظاهرة. لا ينشئ مستخدماً ولا يمنح حماية فعلية لبيانات المتجر.</span>
          </label>
        </div>
        <div className="mt-4 flex gap-2">
          <input className="min-h-12 flex-1 rounded-xl border px-3" placeholder="اسم محل محلي جديد" value={newStoreName} onChange={(event) => setNewStoreName(event.target.value)} />
          <button type="button" className="min-h-12 rounded-xl border border-orange-200 bg-white px-4 font-bold text-[#A33E08] shadow-sm transition hover:bg-orange-50 dark:border-orange-300/20 dark:bg-[#102a40] dark:text-orange-200" onClick={addStore}>إنشاء محل محلي</button>
        </div>
      </section>

      <section id="staff-access" className="mt-5 scroll-mt-24 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_10px_28px_rgba(16,36,58,0.04)] sm:p-6 dark:border-slate-700 dark:bg-[#0b2035]">
        <p className="text-xs font-bold text-[#C94D0B]">حسابات المستخدمين — مستقلة عن حسابات الديون</p>
        <h2 className="mt-1 text-lg font-black text-[#0F2A47]">إدارة حسابات الموظفين وصلاحياتهم</h2>
        <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm leading-7 text-amber-950">
          <p className="font-extrabold">إدارة الحسابات الفعلية غير مفعّلة من هذه الشاشة حالياً.</p>
          <p className="mt-1">تسجيل الدخول الحالي يعتمد حساب التطبيق، ولا توفر الواجهة بعد إنشاء حساب موظف باسم مستخدم وكلمة مرور، أو دعوته إلى متجر، أو إيقافه، أو ضبط صلاحياته الفعلية.</p>
          <p className="mt-1">قائمة «مالك / مدير / كاشير» أعلاه مجرد قيمة محلية لمعاينة سلوك الواجهة؛ لا تعتبر إثبات هوية ولا حماية بيانات ولا تمنح صلاحية آمنة على الخادم.</p>
          <p className="mt-1">ديون العملاء والموردين أرصدة تجارية مستقلة تماماً، وليست حسابات دخول أو موظفين.</p>
        </div>
        <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm leading-7 text-slate-700">
          <p className="font-bold">متطلبات الإدارة الفعلية عند تصميمها لاحقاً:</p>
          <ul className="mt-1 list-inside list-disc">
            <li>ربط كل موظف بعضوية صريحة في متجر محدد، وعدم منحه وصولاً تلقائياً إلى بقية محلات المالك.</li>
            <li>إنشاء الحساب أو دعوته وتغيير حالته وإعادة تعيين بيانات دخوله عبر مصادقة آمنة، دون تخزين كلمات المرور كنص صريح.</li>
            <li>صلاحيات خادمية لكل دور ولكل متجر، لا مجرد إخفاء أزرار في الواجهة.</li>
            <li>اختبار منع الوصول المتبادل بين المتاجر قبل تفعيل الإدارة.</li>
          </ul>
        </div>
      </section>

      <section id="daily-reminders" className="mt-5 scroll-mt-24 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_10px_28px_rgba(16,36,58,0.04)] sm:p-6 dark:border-slate-700 dark:bg-[#0b2035]">
        <p className="text-xs font-bold text-[#C94D0B]">إعداد يومي</p>
        <h2 className="mt-1 text-lg font-black text-[#0F2A47]">رسائل تذكير الديون</h2>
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
          <button type="button" className="min-h-11 rounded-xl bg-[#C94D0B] px-5 font-bold text-white shadow-sm transition hover:bg-[#A33E08]" onClick={saveReminderTemplate}>حفظ نص التذكير</button>
          <button type="button" className="min-h-11 rounded-xl border border-slate-300 px-4 font-bold text-[#0f2a47] transition hover:border-[#e8590c] hover:bg-orange-50" onClick={() => {
            setDebtReminderTemplate(DEBT_REMINDER_DEFAULT_TEMPLATE)
            saveDebtReminderTemplate(store.id, DEBT_REMINDER_DEFAULT_TEMPLATE)
            setTemplateError('')
            setSuccess('تمت استعادة رسالة التذكير الافتراضية وحفظها لهذا المحل')
            setError('')
          }}>استعادة رسالة «السلام عليكم» الافتراضية</button>
        </div>
      </section>

      <section id="backup-center" className="mt-5 scroll-mt-24 rounded-2xl border border-red-200 bg-white p-5 shadow-[0_10px_28px_rgba(16,36,58,0.04)] sm:p-6 dark:border-red-900/50 dark:bg-[#0b2035]">
        <p className="text-xs font-bold text-red-700">إجراء حساس — يؤثر في جميع المحلات على هذا الجهاز</p>
        <h2 className="mt-1 text-lg font-black text-[#0F2A47]">النسخ الاحتياطي والاستيراد</h2>
        {backupReminder && (
          <p className="mt-3 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            تذكير: يُفضل عمل نسخة احتياطية الآن وحفظها خارج المتصفح.
          </p>
        )}
        <p className="mt-2 rounded-xl border border-red-200 bg-red-50 px-3 py-3 text-sm font-semibold leading-7 text-red-900">الاستيراد ليس مزامنة ولا يضيف بيانات فوق الموجودة: إنه يمسح بيانات جميع المحلات المحلية الحالية ثم يضع بيانات النسخة المختارة بدلاً منها. لا يقتصر أثره على المحل المفتوح.</p>
        <p className="mt-2 text-sm leading-7 text-slate-600">صدّر نسخة JSON واحفظها خارج الجهاز قبل أي استيراد. افحص تاريخ النسخة وأسماء المحلات وعدد السجلات قبل التأكيد. تصدير النسخة لا يستبدل بياناتك.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" className="min-h-12 rounded-xl bg-[#C94D0B] px-5 font-bold text-white shadow-sm transition hover:bg-[#A33E08]" onClick={exportBackup}>تصدير النسخة الاحتياطية</button>
          <input ref={fileRef} type="file" accept=".json,application/json" onClick={() => {
            setPreview(null)
            setImportAcknowledged(false)
            setError('')
          }} onChange={(event) => {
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
            <p className="mt-2 text-sm font-extrabold leading-7 text-red-900">الأثر النهائي: سيُستبدل محتوى كل المحلات والسجلات المحلية الحالية بالنسخة المختارة. لا يمكن التراجع عن ذلك من داخل التطبيق بعد التنفيذ.</p>
            <label className="mt-3 flex cursor-pointer items-start gap-3 rounded-xl border border-red-200 bg-white p-3 text-sm font-bold leading-6 text-red-900">
              <input type="checkbox" className="mt-1 h-5 w-5 shrink-0 accent-red-700" checked={importAcknowledged} onChange={(event) => setImportAcknowledged(event.target.checked)} />
              <span>أفهم أن الاستيراد سيستبدل بيانات جميع المحلات على هذا الجهاز، وليس المحل الحالي فقط، وقد أفقد البيانات الحالية غير الموجودة في النسخة.</span>
            </label>
            <button type="button" disabled={!importAcknowledged} className="mt-3 min-h-12 rounded-xl border border-red-300 bg-red-700 px-4 font-bold text-white disabled:cursor-not-allowed disabled:opacity-40" onClick={() => void confirmImport()}>تأكيد استبدال جميع بيانات الجهاز</button>
          </div>
        )}
      </section>

      <section id="data-protection" className="mt-5 scroll-mt-24 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_10px_28px_rgba(16,36,58,0.04)] sm:p-6 dark:border-slate-700 dark:bg-[#0b2035]">
        <p className="text-xs font-bold text-[#C94D0B]">حماية البيانات</p>
        <h2 className="mt-1 text-lg font-black text-[#0F2A47]">حماية تخزين البيانات</h2>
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
