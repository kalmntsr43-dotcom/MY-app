import { useReportDetails } from '../../components/reportDetails'
import { setMotionEnabled, useMotionEnabled } from '../../components/appearance'
import { DepthIcon } from '../../components/ui'
import { Sun, Moon, Monitor, Check, Settings, Printer, ShieldCheck, Palette, Store as StoreIcon, Users, MessageCircle, HardDriveDownload } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { db } from '../../data/db'
import {
   validateCurrentDeviceRecoveryBackup,
  type SameDeviceRecoveryBackup,
} from '../../data/sameDeviceRecoveryBackup'
import {
  restorePortableOfflineBackup,
  validatePortableOfflineBackup,
  type PortableOfflineBackup,
} from '../../data/portableOfflineBackup'
import type { Store } from '../../domain/types'
import { comparePortableArchiveToOwnedCloud, registerLegacyReview, type LegacyReviewReceipt } from '../../data/legacyReconciliationRuntime'
import type { LegacyComparisonReport } from '../../data/legacyReconciliation'
import { createAuthorizedRecoveryBackup, createAuthorizedPortableBackup, restoreAuthorizedDeviceRecovery } from '../../data/deviceRecoveryRuntime'
import { DEBT_REMINDER_DEFAULT_TEMPLATE, buildDebtReminderMessage, saveDebtReminderTemplate, getDebtReminderTemplate, validateDebtReminderTemplate } from '../../domain/debtReminderTemplate'
import { buildReceiptPrintCss, DEFAULT_PRINT_PREFERENCES, getPrintPreferences, savePrintPreferences, type PrintPreferences } from '../../domain/printPreferences'

import type { ThemeMode } from '../../components/AppShell'
import { StaffMembershipsPanel } from './StaffMembershipsPanel'
import { StaffInvitationsPanel } from './StaffInvitationsPanel'


function escapeHtml(value: string): string {
  const replacements: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
  return value.replace(/[&<>"']/g, (character) => replacements[character] ?? character)
}

interface Props {
  themeMode?: ThemeMode
  onThemeChange?: (mode: ThemeMode) => void
  store: Store
  authorizedStores?: Store[]
  onStoreChange: (store: Store) => void
  onMembershipChanged?: () => void
}

export function SettingsScreen({ store, authorizedStores = [store], onStoreChange, onMembershipChanged, themeMode, onThemeChange }: Props) {
  const [showAdvancedReports, setShowAdvancedReports] = useReportDetails(store.id)
  const [palette, setPalette] = useState(() => document.documentElement.dataset.palette || 'emerald')
  const motion = useMotionEnabled()
  const [largeText, setLargeText] = useState(() => document.documentElement.dataset.textSize === 'large')
  function chooseDisplay(key: 'motion' | 'textSize', value: string) {
    if (key === 'motion') return setMotionEnabled(value !== 'off')
    document.documentElement.dataset[key] = value
    try { localStorage.setItem('daftar-display-' + key, value) } catch { /* session only */ }
    setLargeText(value === 'large')
  }
  function choosePalette(value: string) {
    setPalette(value)
    document.documentElement.dataset.palette = value
    try { localStorage.setItem('daftar-palette-v1', value) } catch { /* session only */ }
  }
  const [stores, setStores] = useState<Store[]>([])
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [preview, setPreview] = useState<SameDeviceRecoveryBackup | null>(null)
  const [restoreConfirmed, setRestoreConfirmed] = useState(false)
  const [restoring, setRestoring] = useState(false)
  const [portablePreview, setPortablePreview] = useState<PortableOfflineBackup | null>(null)
  const [portableConfirmed, setPortableConfirmed] = useState(false)
  const [portableRestoring, setPortableRestoring] = useState(false)
  const [comparison, setComparison] = useState<LegacyComparisonReport | null>(null)
  const [comparing, setComparing] = useState(false)
  const [reviewReceipt, setReviewReceipt] = useState<LegacyReviewReceipt | null>(null)
  const [registeringReview, setRegisteringReview] = useState(false)
  const reviewKey = useRef<string | null>(null)
  const [newStoreName, setNewStoreName] = useState('')
  const [persistentStorage, setPersistentStorage] = useState(false)
  const [backupReminder, setBackupReminder] = useState(false)
  const [debtReminderTemplate, setDebtReminderTemplate] = useState('')
  const [printPreferences, setPrintPreferences] = useState<PrintPreferences>({ ...DEFAULT_PRINT_PREFERENCES })
  const [templateError, setTemplateError] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  const portableFileRef = useRef<HTMLInputElement>(null)

  async function reload() {
    setStores(authorizedStores.filter(item => item.onboardingCompleted === true))
  }

  useEffect(() => {
    void reload()
    setDebtReminderTemplate(getDebtReminderTemplate(store.id))
    setPrintPreferences(getPrintPreferences(store.id))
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
    const authorized = authorizedStores.find(item => item.id === next.id)
    if (!authorized) return
    setDebtReminderTemplate(getDebtReminderTemplate(authorized.id))
    setPrintPreferences(getPrintPreferences(authorized.id))
    setTemplateError('')
    onStoreChange(authorized)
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


  function saveCurrentPrintPreferences() {
    try { savePrintPreferences(store.id, printPreferences); setSuccess('تم حفظ إعدادات الطباعة لهذا المحل على هذا الجهاز.'); setError('') }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'تعذر حفظ إعدادات الطباعة') }
  }
  function printTestReceipt() {
    const win = window.open('', '_blank', 'width=420,height=640')
    if (!win) { setError('المتصفح منع فتح نموذج الطباعة التجريبي'); return }
    const printCss = buildReceiptPrintCss(printPreferences)
    win.document.write(`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>نموذج طباعة</title><style>${printCss}</style></head><body>
      <h1>${escapeHtml(store.name)}</h1><p class="muted">نموذج تجريبي لإعداد الطابعة</p>
      <table><thead><tr><th>البيان</th><th>الكمية</th><th>المبلغ</th></tr></thead><tbody><tr><td>صنف تجريبي</td><td>1 حبة</td><td>1,000 ر.ي</td></tr></tbody></table>
      <div class="totals"><div class="line grand"><span>الإجمالي</span><strong>1,000 ر.ي</strong></div></div>
      <div class="actions"><button onclick="window.print()">طباعة النموذج</button><button onclick="window.close()">إغلاق</button></div>
    </body></html>`)
    win.document.close()
  }

  function resetPrintPreferences() {
    const defaults = { ...DEFAULT_PRINT_PREFERENCES }
    setPrintPreferences(defaults)
    try {
      savePrintPreferences(store.id, defaults)
      setSuccess('تمت استعادة إعدادات الطباعة الافتراضية وحفظها لهذا الجهاز.')
      setError('')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر استعادة إعدادات الطباعة')
    }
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
      const payload = await createAuthorizedRecoveryBackup()
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
      if (blob.size > 100 * 1024 * 1024) throw new Error('حجم النسخة يتجاوز 100 ميجابايت؛ لم يبدأ التنزيل لتجنب إنشاء ملف قد يتعذر استيراده من المتصفح.')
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
      setSuccess('تم تجهيز نسخة استعادة كاملة للجهاز الحالي، وتشمل بيانات المحل والمزامنة. احفظها خارج الجهاز.')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر تصدير النسخة')
    }
  }

  async function readBackup(file: File) {
    setError('')
    setSuccess('')
    setPreview(null)
    setRestoreConfirmed(false)
    if (file.size === 0) {
      setError('ملف النسخة فارغ.')
      return
    }
    if (file.size > 100 * 1024 * 1024) {
      setError('حجم ملف النسخة يتجاوز 100 ميجابايت. اختر ملفاً أصغر.')
      return
    }
    if (!file.name.toLowerCase().endsWith('.json') && file.type !== 'application/json') {
      setError('اختر ملف نسخة احتياطية بصيغة JSON.')
      return
    }
    try {
      const text = await file.text()
      const parsed: unknown = JSON.parse(text)
      const result = await validateCurrentDeviceRecoveryBackup(parsed)
      if (!result.valid) {
        setError(result.message)
        return
      }
      setPreview(result.backup ?? null)
      setRestoreConfirmed(false)
    } catch {
      setError('الملف غير صالح؛ يجب أن يكون JSON صحيحاً')
    }
  }

  async function exportPortableBackup() {
    setError('')
    setSuccess('')
    try {
      const payload = await createAuthorizedPortableBackup()
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
      if (blob.size > 100 * 1024 * 1024) throw new Error('حجم نسخة النقل يتجاوز 100 ميجابايت.')
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `daftar-portable-${new Date().toISOString().slice(0, 10)}.json`
      link.style.display = 'none'
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
      setSuccess('تم تجهيز نسخة نقل محمولة. لا تحتوي على هوية الجهاز أو مؤشرات المزامنة.')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر تجهيز نسخة النقل')
    }
  }

  async function readPortableBackup(file: File) {
    setError('')
    setSuccess('')
    setPortablePreview(null)
    setComparison(null)
    setReviewReceipt(null)
    reviewKey.current = null
    setPortableConfirmed(false)
    if (!file.size || file.size > 100 * 1024 * 1024 ||
        (!file.name.toLowerCase().endsWith('.json') && file.type !== 'application/json')) {
      setError('اختر ملف JSON صالحاً لا يتجاوز 100 ميجابايت.')
      return
    }
    try {
      const parsed: unknown = JSON.parse(await file.text())
      const result = await validatePortableOfflineBackup(parsed)
      if (!result.valid) {
        setError(result.message)
        return
      }
      setPortablePreview(result.backup ?? null)
    } catch {
      setError('تعذر قراءة ملف النقل؛ تحقق من أنه JSON صحيح.')
    }
  }

  async function comparePortable() {
    if (!portablePreview || comparing) return
    setComparing(true)
    setComparison(null)
    setReviewReceipt(null)
    reviewKey.current = null
    setError('')
    try { setComparison(await comparePortableArchiveToOwnedCloud(portablePreview, store.id)) }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'تعذرت مقارنة النسخة') }
    finally { setComparing(false) }
  }

  async function saveReviewCase() {
    if (!comparison || !portablePreview || comparison.storeId !== store.id ||
        comparison.checksum !== portablePreview.checksum || registeringReview) return
    setRegisteringReview(true)
    setError('')
    try {
      reviewKey.current ??= crypto.randomUUID()
      setReviewReceipt(await registerLegacyReview(comparison, reviewKey.current))
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'تعذر تسجيل المراجعة') }
    finally { setRegisteringReview(false) }
  }

  async function confirmPortableImport() {
    if (!portablePreview || !portableConfirmed || portableRestoring) return
    setError('')
    setSuccess('')
    setPortableRestoring(true)
    try {
      const count = await restorePortableOfflineBackup(portablePreview)
      const importedStores = (await db.stores.toArray()).filter((item) => item.onboardingCompleted === true)
      // An ownerless imported archive is not a selectable cloud workspace.
      void importedStores
      setPortablePreview(null)
      setPortableConfirmed(false)
      if (portableFileRef.current) portableFileRef.current.value = ''
      setSuccess(`تم نقل ${count} سجلاً إلى هذا الجهاز. بقيت المزامنة متوقفة عمداً حتى إتمام ربط سحابي مستقل وآمن.`)
      await reload()
      window.setTimeout(() => window.location.reload(), 1200)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر استيراد نسخة النقل')
    } finally {
      setPortableRestoring(false)
    }
  }
  async function confirmImport() {
    if (!preview || !restoreConfirmed || restoring) return
    setError('')
    setSuccess('')
    setRestoring(true)
    try {
      const count = await restoreAuthorizedDeviceRecovery(preview)
      setPreview(null)
      setRestoreConfirmed(false)
      if (fileRef.current) fileRef.current.value = ''
      setSuccess(`اكتملت استعادة الجهاز نفسه بنجاح. عدد السجلات المستعادة: ${count}. أعد تحميل التطبيق إذا لم تتحدث بعض الشاشات.`)
      const restoredStores = (await db.stores.toArray()).filter((item) => item.onboardingCompleted === true)
      const active = restoredStores.find((item) => item.id === store.id)
      if (active && authorizedStores.some(item => item.id === active.id)) onStoreChange(active)
      await reload()
      window.setTimeout(() => window.location.reload(), 1200)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذرت استعادة النسخة')
    } finally {
      setRestoring(false)
    }
  }

  return (
    <main dir="rtl" className={`page-settings mx-auto w-full max-w-6xl px-3 py-5 sm:px-5 md:px-8 ${store.activity !== 'restaurant' ? 'retail-layout-refined' : ''}`}>
      <header className="rounded-[1.6rem] border border-slate-200/80 bg-white p-5 shadow-[0_12px_32px_rgba(16,36,58,0.045)] sm:p-6 dark:border-slate-700 dark:bg-ds-surface"><div className="flex min-w-0 items-start gap-3"><DepthIcon icon={Settings} kind="brand" size="feature" /><div className="min-w-0"><p className="text-xs font-extrabold tracking-wide text-ds-action">مركز التحكم</p><h1 className="mt-1 text-2xl font-black tracking-tight text-ds-ink dark:text-slate-100 sm:text-[1.75rem]">الإعدادات</h1><p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500 dark:text-slate-400">إعدادات المحل اليومية منفصلة عن حسابات الموظفين وإجراءات حماية البيانات الحساسة.</p></div></div></header>
      <nav aria-label="أقسام الإعدادات" className="settings-directory">
        {([
          ['#appearance-settings', 'المظهر', Palette, 'brand'],
          ['#report-details-settings', 'عرض التقارير', Palette, 'menu'],
          ['#shop-settings', 'المحل', StoreIcon, 'products'],
          ['#print-settings', 'الطباعة والأجهزة', Printer, 'purchase'],
          ['#staff-access', 'الموظفون والصلاحيات', Users, 'menu'],
          ['#daily-reminders', 'التذكيرات', MessageCircle, 'credit'],
          ['#backup-center', 'النسخ والاستيراد', HardDriveDownload, 'stock'],
          ['#data-protection', 'حماية البيانات', ShieldCheck, 'collect'],
        ] as const).map(([href, label, Icon, kind]) => <button key={href} type="button" onClick={() => { const target = document.getElementById(href.slice(1)); if (!target) return; if (target instanceof HTMLDetailsElement) target.open = true; target.setAttribute('tabindex', '-1'); target.scrollIntoView({ block: 'start' }); target.focus({ preventScroll: true }) }} className="ui-button ui-button-secondary !justify-start text-start text-xs sm:text-sm"><DepthIcon icon={Icon} kind={kind} size="nav" /><span className="min-w-0 break-words">{label}</span></button>)}
      </nav>

      <details id="appearance-settings" className="ui-surface mt-4 p-4 space-y-4">
        <summary className="appearance-heading">
          <DepthIcon icon={Palette} kind="menu" />
          <span>المظهر والتخصيص<span className="block text-xs font-normal text-[var(--ds-muted)]">الألوان، الوضع الليلي والنهاري، النص والحركة</span></span>
        </summary>
        {onThemeChange && <fieldset><legend className="mb-2 text-sm font-bold">وضع الألوان</legend><div className="mode-options">{(['light','dark','system'] as const).map(value => <button key={value} type="button" aria-pressed={themeMode === value} onClick={() => onThemeChange(value)} className={`ui-button ${themeMode === value ? 'ui-button-primary' : 'ui-button-secondary'}`}>
          {value === 'light' ? <Sun aria-hidden="true" size={19} /> : value === 'dark' ? <Moon aria-hidden="true" size={19} /> : <Monitor aria-hidden="true" size={19} />}
          {({light:'نهاري',dark:'ليلي',system:'تلقائي'})[value]}</button>)}</div></fieldset>}
        <fieldset><legend className="mb-2 text-sm font-bold">لون الهوية</legend><div className="palette-options">{[{id:'emerald',label:'زمردي'},{id:'ocean',label:'أزرق محيطي'},{id:'violet',label:'بنفسجي'},{id:'sapphire',label:'ياقوتي'}].map(item => <button key={item.id} type="button" aria-pressed={palette === item.id} onClick={() => choosePalette(item.id)} className="ui-button ui-button-secondary">
          <span className="palette-swatch" style={{backgroundColor:`var(--palette-${item.id})`}} aria-hidden="true">
            {palette === item.id && <Check size={17} />}
          </span>{item.label}</button>)}</div></fieldset>
        <div className="appearance-preference"><label htmlFor="appearance-motion">الحركات الفنية</label><input id="appearance-motion" type="checkbox" checked={motion} onChange={event => chooseDisplay('motion', event.target.checked ? 'on' : 'off')} /></div>
        <div className="appearance-preference"><label htmlFor="appearance-text">تكبير النصوص</label><input id="appearance-text" type="checkbox" checked={largeText} onChange={event => chooseDisplay('textSize', event.target.checked ? 'large' : 'normal')} /></div>
        <button type="button" className="ui-button ui-button-secondary" onClick={() => { choosePalette('emerald'); chooseDisplay('motion','on'); chooseDisplay('textSize','normal'); onThemeChange?.('system') }}>استعادة المظهر الافتراضي</button>
      </details>
      <section id="report-details-settings" className="ui-surface mt-4 p-4">
        <h2 className="font-bold">عرض التقارير والملخصات</h2>
        <div className="appearance-preference mt-3"><label htmlFor="advanced-report-details">إظهار التفاصيل المالية والمخزون المتقدمة</label><input id="advanced-report-details" type="checkbox" checked={showAdvancedReports} onChange={event => setShowAdvancedReports(event.target.checked)} /></div>
        <p className="mt-2 text-xs text-[var(--ds-muted)]">يطبق الاختيار على الرئيسية والتقارير لهذا المحل على هذا الجهاز. تبقى الملخصات الأساسية متاحة.</p>
      </section>

      <section id="shop-settings" className="mt-5 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_10px_28px_rgba(16,36,58,0.04)] sm:p-6 dark:border-slate-700 dark:bg-ds-surface">
        <div className="settings-section-heading"><h2 className="font-bold">المحل الحالي</h2><p>راجع المحل المحدد والدور المسجل له.</p></div>
        <p className="mt-2 rounded-xl border border-notice-200 bg-notice-50 px-3 py-2 text-sm leading-6 text-notice-900">تنبيه: لا يمكن تغيير دور الحساب من هذه الشاشة. إنشاء محل هنا محلي فقط ولا يمثل إنشاء محل سحابي.</p>
        <p className="mt-2 text-lg">{store.name}</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <select className="ui-field" value={store.id} onChange={(event) => {
            const next = stores.find((item) => item.id === event.target.value)
            if (next) void switchStore(next)
          }}>
            {stores.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
          <div id="staff-access" className="block text-sm font-semibold text-slate-700">
            <p>الدور المسجل للمحل</p>
            <p className="mt-1 rounded-xl border px-3 py-3">{({ owner: 'مالك', manager: 'مدير', cashier: 'كاشير' })[store.role]}</p>
            <span className="mt-1 block text-xs leading-5 text-slate-500">عرض فقط؛ لا يمكن تغيير صلاحيتك محلياً. الدور المعروض وحده ليس إثباتاً لصلاحية الحساب. يتطلب التفويض الحقيقي عضوية صريحة في متجر محدد وصلاحيات خادمية لكل دور ولكل متجر. إدارة الحسابات الفعلية غير مفعّلة بعد من هذه الشاشة.</span>
          </div>
        </div>
        <div className="mt-4 flex gap-2">
          <input className="ui-field flex-1" placeholder="اسم محل محلي جديد" value={newStoreName} onChange={(event) => setNewStoreName(event.target.value)} />
          <button type="button" className="ui-button ui-button-secondary" onClick={addStore}>إنشاء محل محلي</button>
        </div>
      </section>


      <section id="print-settings" className="mt-5 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_10px_28px_rgba(16,36,58,0.04)] sm:p-6 dark:border-slate-700 dark:bg-ds-surface">
        <div className="settings-section-heading"><h2 className="font-bold">الطباعة والأجهزة</h2><p>اضبط مقاس ورق الإيصال وحجم الخط للطابعة المستخدمة على هذا الجهاز.</p></div>
        <p className="mt-2 rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-sm leading-6 text-sky-900">هذه تفضيلات محلية لهذا الجهاز والمحل؛ لا تُرفع إلى قاعدة بيانات المحل لأن نوع الورق والطابعة قد يختلفان من جهاز لآخر. الطباعة تتم عبر نافذة الطباعة في المتصفح بعد توصيل الطابعة أو إقرانها بنظام الجهاز.</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className="block text-sm font-bold">عرض ورق الإيصال
            <select className="ui-field mt-2" value={printPreferences.paperWidth} onChange={(event) => setPrintPreferences((current) => ({ ...current, paperWidth: event.target.value as PrintPreferences['paperWidth'] }))}>
              <option value="58mm">حراري 58 مم</option><option value="80mm">حراري 80 مم</option><option value="a4">ورق A4</option>
            </select>
          </label>
          <label className="block text-sm font-bold">حجم خط الإيصال
            <select className="ui-field mt-2" value={printPreferences.fontSize} onChange={(event) => setPrintPreferences((current) => ({ ...current, fontSize: event.target.value as PrintPreferences['fontSize'] }))}>
              <option value="small">صغير</option><option value="normal">متوسط</option><option value="large">كبير</option>
            </select>
          </label>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" className="ui-button ui-button-primary" onClick={saveCurrentPrintPreferences}>حفظ إعدادات الطباعة</button>
          <button type="button" className="ui-button ui-button-secondary" onClick={printTestReceipt}>طباعة نموذج تجريبي</button>
          <button type="button" className="ui-button ui-button-secondary" onClick={resetPrintPreferences}>إعادة الإعدادات الافتراضية</button>
        </div>
        <p className="mt-3 text-xs leading-6 text-slate-500">قارئ الباركود USB أو Bluetooth يعمل عند إقرانه بوضع لوحة المفاتيح (HID). أما الطابعة فتظهر ضمن خيارات الطباعة التي يوفرها نظام الهاتف أو الكمبيوتر؛ لا يرسل التطبيق أوامر تشغيل مباشرة إلى الطابعة.</p>
      </section>
      {store.syncStatus === 'linked' && store.role === 'owner' && <StaffMembershipsPanel key={store.id} store={store} />}
      {onMembershipChanged && (store.cacheAccess?.userId ?? store.ownerUserId) && <StaffInvitationsPanel userId={(store.cacheAccess?.userId ?? store.ownerUserId)!} onChanged={onMembershipChanged} />}

      <section className="mt-5 rounded-2xl border border-sky-200 bg-white p-5 shadow-[0_10px_28px_rgba(16,36,58,0.04)] sm:p-6 dark:border-sky-900 dark:bg-ds-surface">
        <h2 className="font-bold">نقل البيانات إلى جهاز آخر</h2>
        <a href="/review-legacy" className="mt-2 inline-block text-sm font-bold underline">فحص نسخة قديمة في صفحة مستقلة قبل تنزيل المحل</a>
        <p className="mt-2 text-sm leading-7 text-slate-600 dark:text-slate-300">هذا مسار مختلف عن استعادة الجهاز نفسه. يصدر الجداول التجارية الـ26 فقط، ولا ينقل هوية الجهاز أو أحداث Outbox أو خرائط المعرّفات أو مؤشرات المزامنة أو نوايا العمليات. قبل التصدير، حدّث الجهاز المصدر واتركه يكمل المزامنة والسحب. يفحص التطبيق خلو قائمة الإرسال والعمليات المعلقة محلياً، لكنه لا يستعلم من الخادم عن تغييرات لم تُسحب بعد.</p>
        <p className="mt-2 rounded-xl border border-notice-300 bg-notice-50 px-3 py-2 text-sm leading-6 text-notice-900">مهم: بعد الاستيراد تبقى بيانات المحل محلية على الجهاز الجديد، وتظل المزامنة متوقفة حتى تنفيذ إجراء ربط سحابي مستقل. لا تستخدم هذا المسار كطريقة لنسخ جهازين متزامنين بالتوازي.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" className="ui-button ui-button-secondary" onClick={() => void exportPortableBackup()}>تصدير نسخة النقل</button>
          <input ref={portableFileRef} type="file" accept=".json,application/json" onChange={(event) => {
            const file = event.target.files?.[0]
            if (file) void readPortableBackup(file)
          }} />
        </div>
        {portablePreview && (
          <div className="mt-4 rounded-2xl border border-notice-300 bg-notice-50 p-4">
            <p className="font-bold">معاينة نسخة النقل</p>
            <p className="mt-1 text-sm">الإصدار: {portablePreview.formatVersion} · تاريخ التصدير: {portablePreview.exportedAt}</p>
            <p className="mt-1 text-sm">المحلات: {portablePreview.tables.stores.map((item) => String((item as { name?: unknown }).name ?? 'محل دون اسم')).join('، ')}</p>
            <p className="mt-1 text-sm">الجداول: {Object.keys(portablePreview.tables).length} · السجلات: {Object.values(portablePreview.tables).reduce((total, rows) => total + rows.length, 0)}</p>
            <p className="mt-2 text-sm font-semibold text-red-800">سيُرفض الاستيراد إذا كانت قاعدة الجهاز الجديد تحتوي على أي سجل. لن يتم نقل حساب المالك أو ربط المزامنة من الجهاز المصدر.</p>
            <button type="button" disabled={comparing || portableRestoring} aria-busy={comparing} className="ui-button ui-button-secondary mt-3" onClick={() => void comparePortable()}>{comparing ? 'جارٍ مقارنة النسخة...' : 'مقارنة بالمحل السحابي الحالي دون استيراد'}</button>
            {comparison && comparison.storeId === store.id && comparison.checksum === portablePreview.checksum && <div className="mt-4 rounded-xl border bg-white p-3 text-slate-800">
              <p className="font-bold">تقرير الفحص — الربط ما زال متوقفاً</p>
              <p className="text-xs leading-6">نسخة {comparison.archiveExportedAt} · مراجعة الخادم {comparison.cloudRevision}. تطابق المعرّفات لا يثبت تطابق القيم أو صحة الدمج. لم تُعدّل السجلات المحلية أو السحابية.</p>
              <div className="overflow-x-auto"><table className="w-full text-xs"><thead><tr>{['السجلات','محلي','سحابي','معرّف مطابق','محلي فقط','غير مطابق سحابياً','ملتبس'].map(label=><th key={label} className="p-2 text-start">{label}</th>)}</tr></thead><tbody>{comparison.families.map(item=><tr key={item.label} className="border-t">{[item.label,item.local,item.cloud,item.matched,item.localOnly,item.cloudOnly,item.ambiguous].map((value,index)=><td key={index} className="p-2">{value}</td>)}</tr>)}</tbody></table></div>
              <h3 className="mt-3 font-bold">مجاميع للفحص بالريال اليمني</h3>
              <p className="text-xs">هذه مجاميع خام وليست تقرير أرباح أو ترخيصاً بتسوية الأرصدة.</p>
              <div className="overflow-x-auto"><table className="w-full text-xs"><thead><tr><th className="p-2 text-start">البند</th><th className="p-2">محلي</th><th className="p-2">سحابي</th></tr></thead><tbody>{comparison.totals.map(item=><tr className="border-t" key={item.label}><td className="p-2">{item.label}</td><td className="p-2">{item.local ?? 'غير متحقق'}</td><td className="p-2">{item.cloud ?? 'غير متحقق'}</td></tr>)}</tbody></table></div>
              <details className="mt-3 rounded-lg border p-2">
                <summary className="cursor-pointer text-sm font-bold">تفاصيل الاختلافات ({comparison.totalFindings})</summary>
                <p className="mt-2 text-xs">فحص حقول محددة فقط. تطابقها لا يثبت صحة التاريخ المالي كاملاً. يعرض أول 100 نتيجة؛ يحتوي التقرير القابل للحفظ على أول 1000 نتيجة.</p>
                <div className="overflow-x-auto"><table className="w-full text-xs"><thead><tr>{['النوع','معرّف محلي','معرّف سحابي','نتيجة الفحص','الحقول'].map(label=><th key={label} className="p-2 text-start">{label}</th>)}</tr></thead><tbody>
                  {comparison.findings.slice(0,100).map((item,index)=><tr key={index} className="border-t">{[item.family,item.localId??'—',item.cloudId??'—',({local_only:'محلي فقط',cloud_only:'سحابي فقط',ambiguous:'هوية ملتبسة',different_fields:'قيم مختلفة',unverified_fields:'حقول غير متحققة'})[item.kind],item.fields?.join('، ')??'—'].map((value,column)=><td key={column} className="max-w-52 break-all p-2">{value}</td>)}</tr>)}
                </tbody></table></div>
                <button type="button" className="ui-button ui-button-secondary mt-2" onClick={()=>{
                  const url=URL.createObjectURL(new Blob([JSON.stringify(comparison,null,2)],{type:'application/json'}))
                  const link=document.createElement('a');link.href=url;link.download='daftar-legacy-review-'+comparison.cloudRevision+'.json';link.click()
                  setTimeout(()=>URL.revokeObjectURL(url),1000)
                }}>حفظ تقرير الاختلافات</button>
              </details>
              <p className="mt-2 text-xs font-semibold">سجلات غير مطابقة على مستوى الهوية الفردية:</p>
              {comparison.excluded.map(item=><p key={item.label} className="text-xs">{item.label}: {item.local} محلي / {item.cloud ?? 'غير متاح'} سحابي</p>)}
              <p className="mt-2 text-sm font-bold text-notice-900">لا يتضمن هذا الفحص دمجاً أو إنشاء مؤشر مزامنة. يجب اعتماد تسوية مستقلة عند وجود اختلاف.</p>
              <button type="button" className="ui-button ui-button-secondary mt-2" disabled={registeringReview || comparing} aria-busy={registeringReview} onClick={()=>void saveReviewCase()}>{registeringReview?'جارٍ تسجيل المراجعة...':'تسجيل حالة مراجعة سحابية دون دمج'}</button>
              {reviewReceipt && reviewReceipt.storeId === comparison.storeId && reviewReceipt.archiveChecksum === comparison.checksum && reviewReceipt.snapshotRevision === comparison.cloudRevision && <p role="status" className="mt-2 text-sm">حالة المراجعة: {reviewReceipt.caseId} · {reviewReceipt.stale?'تغيّرت السحابة؛ أعد الفحص':'موقوفة بانتظار التسوية'} · ينتهي الإيصال {new Date(reviewReceipt.expiresAt).toLocaleString('ar-YE')}. لا يسمح هذا الإيصال باستيراد السجلات.</p>}
            </div>}
            <label className="mt-3 flex items-start gap-2 text-sm font-bold text-red-900"><input type="checkbox" checked={portableConfirmed} onChange={(event) => setPortableConfirmed(event.target.checked)} className="mt-1 h-4 w-4" />أؤكد أنني أستورد إلى جهاز فارغ وأفهم أن المزامنة ستبقى متوقفة بعد النقل.</label>
            <button type="button" disabled={!portableConfirmed || portableRestoring} className="mt-3 min-h-11 rounded-xl border border-red-300 bg-red-700 px-4 font-bold text-white disabled:cursor-not-allowed disabled:opacity-40" onClick={() => void confirmPortableImport()}>{portableRestoring ? 'جارٍ نقل البيانات...' : 'تأكيد استيراد نسخة النقل'}</button>
          </div>
        )}
      </section>
      <section id="daily-reminders" className="mt-5 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_10px_28px_rgba(16,36,58,0.04)] sm:p-6 dark:border-slate-700 dark:bg-ds-surface">
        <div className="settings-section-heading"><h2 className="font-bold">رسائل تذكير الديون</h2><p>خصص صياغة التذكير وراجع معاينته قبل الحفظ.</p></div>
        <p className="mt-2 text-sm leading-6 text-slate-500">اكتب أسلوب الرسالة الذي يناسبك. سيستخدم النص نفسه عند تجهيز تذكير واتساب أو SMS، مع إدراج بيانات العميل والمحل والمبلغ تلقائياً.</p>
        <div className="mt-3 rounded-xl border border-slate-200/80 bg-ds-surface-soft p-3 text-sm leading-7 text-ds-ink">
          <p className="font-bold">قواعد ثابتة لا تحذفها من النص:</p>
          <ul className="mt-1 list-inside list-disc">
            <li><code>{'{customerName}'}</code> اسم العميل</li>
            <li><code>{'{storeName}'}</code> اسم المحل</li>
            <li><code>{'{balance}'}</code> المبلغ المستحق</li>
          </ul>
          <p className="mt-1 text-xs text-slate-500">يمكنك تغيير التحية وطريقة الكلام، لكن هذه المتغيرات تبقى ضرورية حتى لا تُرسل رسالة ناقصة.</p>
        </div>
        <textarea
          className="ui-field mt-3 !min-h-32 text-sm leading-7"
          value={debtReminderTemplate}
          onChange={(event) => { setDebtReminderTemplate(event.target.value); setTemplateError('') }}
          aria-label="نص تذكير الديون"
          placeholder={DEBT_REMINDER_DEFAULT_TEMPLATE}
        />
        {templateError && <p className="mt-2 text-sm text-red-700" role="alert">{templateError}</p>}
        <div className="mt-3 rounded-xl border border-slate-200/80 bg-ds-surface-soft p-3">
          <p className="text-xs font-bold text-slate-500">معاينة شكل الرسالة</p>
          <p className="mt-2 whitespace-pre-wrap text-sm leading-7 text-slate-800">{buildDebtReminderMessage(debtReminderTemplate || DEBT_REMINDER_DEFAULT_TEMPLATE, { customerName: 'أحمد', storeName: store.name, balance: '5,000 ر.ي' })}</p>
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className="ui-button ui-button-primary" onClick={saveReminderTemplate}>حفظ نص التذكير</button>
          <button type="button" className="ui-button ui-button-secondary" onClick={() => {
            setDebtReminderTemplate(DEBT_REMINDER_DEFAULT_TEMPLATE)
            saveDebtReminderTemplate(store.id, DEBT_REMINDER_DEFAULT_TEMPLATE)
            setTemplateError('')
            setSuccess('تمت استعادة رسالة التذكير الافتراضية وحفظها لهذا المحل')
            setError('')
          }}>استعادة رسالة «السلام عليكم» الافتراضية</button>
        </div>
      </section>

      <section id="backup-center" className="mt-5 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_10px_28px_rgba(16,36,58,0.04)] sm:p-6 dark:border-slate-700 dark:bg-ds-surface">
        <div className="settings-section-heading"><h2 className="font-bold">النسخ الاحتياطي</h2><p>صدّر نسخة آمنة أو افحص ملفاً قبل استيراده.</p></div>
        {backupReminder && (
          <p className="mt-3 rounded-xl border border-notice-300 bg-notice-50 px-3 py-2 text-sm text-notice-900">
            تذكير: يُفضل عمل نسخة احتياطية الآن وحفظها خارج المتصفح.
          </p>
        )}
        <p className="mt-2 text-sm text-slate-500">أنشئ نسخة استعادة كاملة مرتبطة بهوية هذا المتصفح. الاستعادة تستبدل جميع بيانات قاعدة هذا الجهاز دفعة واحدة، ولا تصلح للنقل إلى متصفح أو جهاز آخر. مسح بيانات الموقع أو تغيير ملف المتصفح يغيّر الهوية ويمنع الاستعادة.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" className="ui-button ui-button-secondary" onClick={exportBackup}>تصدير النسخة الاحتياطية</button>
          <input ref={fileRef} type="file" accept=".json,application/json" onClick={() => {
            setPreview(null)
            setError('')
          }} onChange={(event) => {
            const file = event.target.files?.[0]
            if (file) void readBackup(file)
          }} />
        </div>

        {preview && (
          <div className="mt-4 rounded-2xl border border-notice-300 bg-notice-50 p-4">
            <p className="font-bold">معاينة النسخة</p>
            <p className="mt-1 text-sm">إصدار الاستعادة: {preview.formatVersion} · تاريخ التصدير: {preview.exportedAt}</p>
            <p className="mt-1 text-sm">المحلات داخل النسخة: {preview.tables.stores.map((item) => String((item as { name?: unknown }).name ?? 'محل دون اسم')).join('، ') || 'لا توجد محلات'}</p>
            <p className="mt-1 text-sm">عدد السجلات: {Object.values(preview.tables).reduce((total, rows) => total + rows.length, 0)} · عدد الجداول: {Object.keys(preview.tables).length} · هوية الجهاز مطابقة</p>
            <p className="mt-2 text-sm font-semibold text-red-800">تحذير: هذه عملية استبدال كاملة وغير قابلة للتراجع من داخل التطبيق. تُستعاد الجداول في معاملة واحدة بعد التحقق من هوية الجهاز وملكية جميع المحلات. تُرفض النسخة إذا كانت هناك مزامنة جارية أو سجلات أو مؤشرات أحدث أو مختلفة. أغلق التبويبات الأخرى واحتفظ بنسخة حديثة.</p>
            <label className="mt-3 flex items-start gap-2 text-sm font-bold text-red-900"><input type="checkbox" checked={restoreConfirmed} onChange={(event) => setRestoreConfirmed(event.target.checked)} className="mt-1 h-4 w-4" />أفهم أن الاستعادة ستمسح بيانات قاعدة هذا المتصفح وتستبدلها بالكامل بالنسخة المحددة.</label>
            <button type="button" disabled={!restoreConfirmed || restoring} className="mt-3 min-h-11 rounded-xl border border-red-300 bg-red-700 px-4 font-bold text-white disabled:cursor-not-allowed disabled:opacity-40" onClick={() => void confirmImport()}>{restoring ? 'جارٍ استعادة البيانات...' : 'تأكيد الاستبدال الكامل واستعادة النسخة'}</button>
          </div>
        )}
      </section>

      <section id="data-protection" className="mt-5 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_10px_28px_rgba(16,36,58,0.04)] sm:p-6 dark:border-slate-700 dark:bg-ds-surface">
        <div className="settings-section-heading"><h2 className="font-bold">حماية تخزين البيانات</h2><p>تحقق من دعم المتصفح للتخزين الدائم على هذا الجهاز.</p></div>
        <p className="mt-2 text-sm text-slate-500">
          الحالة: {persistentStorage ? 'التخزين الدائم مفعل' : 'التخزين غير مؤكد كدائم'}
        </p>
        <button
          type="button"
          disabled={persistentStorage}
          className="mt-3 min-h-12 rounded-xl border border-ds-action px-5 disabled:opacity-40"
          onClick={requestPersistentStorage}
        >
          طلب التخزين الدائم
        </button>
      </section>

      {error && <p className="mt-4 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-200" role="alert">{error}</p>}
      {success && <p className="mt-4 rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{success}</p>}
    </main>
  )
}
