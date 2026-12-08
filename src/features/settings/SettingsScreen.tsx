import { useEffect, useRef, useState } from 'react'
import { db } from '../../data/db'
import { createBackup, importBackup, validateBackup, type BackupPayload } from '../../domain/backup'
import type { Role, Store } from '../../domain/types'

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
  const fileRef = useRef<HTMLInputElement>(null)

  async function reload() {
    setStores((await db.stores.toArray()).filter((item) => item.onboardingCompleted === true))
  }

  useEffect(() => {
    void reload()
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
  }, [])

  async function switchStore(next: Store) {
    setRole(next.role)
    onStoreChange(next)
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
      link.click()
      URL.revokeObjectURL(url)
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
      const active = (await db.stores.toArray()).find((item) => item.onboardingCompleted === true)
      if (active) onStoreChange(active)
      await reload()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر استيراد النسخة')
    }
  }

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-6 md:px-8">
      <h1 className="text-2xl font-bold text-[#0f2a47] dark:text-slate-100">الإعدادات والمحلات والأدوار</h1>

      <section className="mt-5 rounded-3xl border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-[#0b2035]">
        <h2 className="font-bold">المحل الحالي</h2>
        <p className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm leading-6 text-amber-900">تنبيه: تبديل الدور وإنشاء محل من هذه الشاشة يُحفظان محلياً على هذا الجهاز فقط حالياً. لا يمثل ذلك صلاحيات حساب آمنة أو إنشاء محل سحابي.</p>
        <p className="mt-2 text-lg">{store.name}</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <select className="min-h-12 rounded-xl border px-3" value={store.id} onChange={(event) => {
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
          <button type="button" className="min-h-12 rounded-xl border border-[#e8590c] px-4" onClick={addStore}>إنشاء محل محلي</button>
        </div>
      </section>

      <section className="mt-5 rounded-3xl border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-[#0b2035]">
        <h2 className="font-bold">النسخ الاحتياطي</h2>
        {backupReminder && (
          <p className="mt-3 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            تذكير: يُفضل عمل نسخة احتياطية الآن وحفظها خارج المتصفح.
          </p>
        )}
        <p className="mt-2 text-sm text-slate-500">صدّر نسخة JSON دورية، ثم احفظها خارج المتصفح. الاستيراد يمسح البيانات الحالية ويستبدلها بالنسخة بعد تأكيدها.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" className="min-h-12 rounded-xl bg-[#0f2a47] px-5 font-bold text-white" onClick={exportBackup}>تصدير النسخة الاحتياطية</button>
          <input ref={fileRef} type="file" accept=".json,application/json" onChange={(event) => {
            const file = event.target.files?.[0]
            if (file) void readBackup(file)
          }} />
        </div>

        {preview && (
          <div className="mt-4 rounded-2xl border border-amber-300 bg-amber-50 p-4">
            <p className="font-bold">معاينة النسخة</p>
            <p className="mt-1 text-sm">الإصدار: {preview.schemaVersion} · تاريخ التصدير: {preview.exportedAt}</p>
            <p className="mt-1 text-sm">عدد جداول النسخة: {Object.keys(preview.tables).length}</p>
            <button type="button" className="mt-3 min-h-11 rounded-xl border border-red-300 px-4 text-red-700" onClick={confirmImport}>تأكيد الاستبدال والاستيراد</button>
          </div>
        )}
      </section>

      <section className="mt-5 rounded-3xl border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-[#0b2035]">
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
