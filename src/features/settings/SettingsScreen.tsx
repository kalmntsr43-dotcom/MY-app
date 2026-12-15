import { escapeHtml } from '../../components/escapeHtml'
import { useInventoryPreferences, saveInventoryPreferences, MAX_SUGGESTED_REORDER, type StockFilter, type StockSort } from '../../components/inventoryPreferences'
import { useReportDetails } from '../../components/reportDetails'
import { setMotionEnabled, useMotionEnabled, useSystemReducedMotion } from '../../components/appearance'
import { DepthIcon } from '../../components/ui'
import { Sun, Moon, Monitor, Check, Settings, Printer, ShieldCheck, Palette, Store as StoreIcon, Users, MessageCircle, HardDriveDownload, ChevronLeft, ArrowRight, Search, Smartphone, Cloud, UserRound, BarChart3, ShoppingCart, Boxes } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { db } from '../../data/db'
import { liveQuery } from 'dexie'
import { getSyncQueueSummary, type SyncQueueSummary } from '../../data/syncOutbox'
import { useExpiryNoticeDays, saveExpiryNoticeDays, EXPIRY_NOTICE_DAYS, type ExpiryNoticeDays } from '../../components/pharmacyExpiryPreference'
import { activityPresentation } from '../../components/activityPresentation'
import { useSaleLayout, saveSaleLayout, type SaleLayout, useProductPageSize, saveProductPageSize, PRODUCT_PAGE_SIZES, type ProductPageSize, useTableShortcutCount, saveTableShortcutCount, TABLE_SHORTCUT_COUNTS, type TableShortcutCount } from '../../components/saleLayoutPreference'
import './settingsCenter.css'
import {
   validateCurrentDeviceRecoveryBackup,
  type SameDeviceRecoveryBackup,
} from '../../data/sameDeviceRecoveryBackup'
import {
  restorePortableOfflineBackup,
  validatePortableOfflineBackup,
  type PortableOfflineBackup,
} from '../../data/portableOfflineBackup'
import type { AccessState } from '../../accessGuard'
import type { Store } from '../../domain/types'
import { comparePortableArchiveToOwnedCloud, registerLegacyReview, type LegacyReviewReceipt } from '../../data/legacyReconciliationRuntime'
import type { LegacyComparisonReport } from '../../data/legacyReconciliation'
import { createAuthorizedRecoveryBackup, createAuthorizedPortableBackup, restoreAuthorizedDeviceRecovery } from '../../data/deviceRecoveryRuntime'
import { DEBT_REMINDER_DEFAULT_TEMPLATE, buildDebtReminderMessage, saveDebtReminderTemplate, getDebtReminderTemplate, validateDebtReminderTemplate } from '../../domain/debtReminderTemplate'
import { buildReceiptPrintCss, DEFAULT_PRINT_PREFERENCES, getPrintPreferences, savePrintPreferences, receiptFooter, defaultReceiptFooter, MAX_RECEIPT_FOOTER_LENGTH, MAX_RECEIPT_PHONE_LENGTH, MAX_RECEIPT_ADDRESS_LENGTH, receiptContactLines, receiptLogo, type PrintPreferences } from '../../domain/printPreferences'

import type { ThemeMode } from '../../components/appearance'
import { StaffMembershipsPanel } from './StaffMembershipsPanel'
import { StaffInvitationsPanel } from './StaffInvitationsPanel'


interface Props {
  themeMode?: ThemeMode
  onThemeChange?: (mode: ThemeMode) => void
  store: Store
  authorizedStores?: Store[]
  onStoreChange: (store: Store) => void
  onMembershipChanged?: () => void
  layoutMode?: 'phone' | 'desktop'
  onLayoutModeChange?: (mode: 'phone' | 'desktop') => void
  onSignOut?: () => void
  accountAccess?: AccessState
  onOpenActivation?: () => void
}

export function SettingsScreen(props: Props) {
  return <ScopedSettingsScreen key={props.store.id} {...props} />
}

const sections = [
  { id: 'appearance-settings', label: 'المظهر والواجهة', description: 'الألوان والخط والحركة وطريقة العرض', Icon: Palette, kind: 'brand' },
  { id: 'shop-settings', label: 'إدارة المحل', description: 'المحل الحالي والمحلات المتاحة والنشاط', Icon: StoreIcon, kind: 'products' },
  { id: 'sale-settings', label: 'البيع والكاشير', description: 'موضع الفاتورة وطريقة عرض الأصناف أثناء البيع', Icon: ShoppingCart, kind: 'sale' },
  { id: 'inventory-settings', label: 'المخزون والجرد', description: 'عرض النواقص وترتيب الأصناف وحد التنبيه المقترح', Icon: Boxes, kind: 'stock' },
  { id: 'print-settings', label: 'الطباعة والأجهزة', description: 'مقاس الإيصال والشعار وبيانات التواصل والتذييل واختبار الطابعة والباركود', Icon: Printer, kind: 'purchase' },
  { id: 'staff-access', label: 'الموظفون والصلاحيات', description: 'الدور والعضويات ودعوات الانضمام', Icon: Users, kind: 'menu' },
  { id: 'report-details-settings', label: 'عرض التقارير', description: 'الملخصات والتفاصيل المالية والمخزون', Icon: BarChart3, kind: 'menu' },
  { id: 'daily-reminders', label: 'التذكيرات', description: 'رسائل الديون عبر واتساب وSMS ومتابعة الصلاحية للصيدليات', Icon: MessageCircle, kind: 'credit' },
  { id: 'sync-settings', label: 'المزامنة والاتصال', description: 'حالة الربط والعمليات المعلقة والتعارضات', Icon: Cloud, kind: 'stock' },
  { id: 'backup-center', label: 'النسخ والاستيراد', description: 'نسخ الجهاز والنقل الآمن ومعاينة الاستعادة', Icon: HardDriveDownload, kind: 'stock' },
  { id: 'data-protection', label: 'حماية البيانات', description: 'حالة التخزين الدائم لهذا المتصفح', Icon: ShieldCheck, kind: 'collect' },
  { id: 'account-settings', label: 'الحساب والأمان', description: 'حالة الاشتراك والتفعيل والدور الحالي وإنهاء الجلسة', Icon: UserRound, kind: 'brand' },
] as const

type SectionId = typeof sections[number]['id']

const directoryGroups: { title:string; sections:SectionId[] }[] = [
  { title:'التجربة والبيع', sections:['appearance-settings','sale-settings','print-settings','inventory-settings'] },
  { title:'إدارة العمل', sections:['shop-settings','staff-access','report-details-settings','daily-reminders'] },
  { title:'الحساب والبيانات', sections:['account-settings','sync-settings','backup-center','data-protection'] },
]

function sectionKey(value:string) {
  return value.trim().normalize('NFD').replace(/\p{M}|ـ/gu,'').replace(/ة/g,'ه').toLowerCase()
}

function SyncStatusPanel({ store }: { store: Store }) {
  const [summary, setSummary] = useState<SyncQueueSummary | null>(null)
  const [cursorDate, setCursorDate] = useState<string | null>(null)
  const [intentCount, setIntentCount] = useState<number | null>(null)
  const [failed, setFailed] = useState(false)
  const [online, setOnline] = useState(() => navigator.onLine)
  useEffect(() => {
    const connection = () => setOnline(navigator.onLine)
    window.addEventListener('online', connection)
    window.addEventListener('offline', connection)
    const subscription = liveQuery(async () => {
      const [queue, cursor, intents] = await Promise.all([
        getSyncQueueSummary(store.id),
        db.syncCursors.get(store.id),
        db.operationIntents.where('storeId').equals(store.id).count(),
      ])
      return { queue, date: cursor?.updatedAt ?? null, intents }
    }).subscribe({
      next: ({queue, date, intents}) => { setSummary(queue); setCursorDate(date); setIntentCount(intents); setFailed(false) },
      error: () => { setSummary(null); setCursorDate(null); setIntentCount(null); setFailed(true) },
    })
    return () => { subscription.unsubscribe(); window.removeEventListener('online', connection); window.removeEventListener('offline', connection) }
  }, [store.id])
  return <section className="ui-surface settings-detail-panel p-4">
    <h2 className="font-bold">حالة المزامنة</h2>
    <p className="mt-2 text-sm text-[var(--ds-muted)]">عرض حالة هذا المحل على الجهاز؛ لا يبدأ عملية إرسال أو استعادة.</p>
    <dl className="settings-status-grid mt-4">
      <div><dt>اتصال المتصفح</dt><dd>{online ? 'متصل بالشبكة' : 'غير متصل'}</dd></div>
      <div><dt>ربط المحل</dt><dd>{store.syncStatus === 'linked' ? 'مرتبط' : 'بانتظار الربط'}</dd></div>
      <div><dt>بانتظار الإرسال</dt><dd>{summary?.pending ?? '—'}</dd></div>
      <div><dt>قيد المعالجة</dt><dd>{summary?.processing ?? '—'}</dd></div>
      <div><dt>التعارضات</dt><dd>{summary?.conflict ?? '—'}</dd></div>
      <div><dt>إجمالي قائمة الإرسال المحلية</dt><dd>{summary?.total ?? '—'}</dd></div>
      <div><dt>عمليات محفوظة تنتظر إقرار نتائجها</dt><dd>{intentCount ?? '—'}</dd></div>
    </dl>
    <p className="mt-3 text-sm">آخر تحديث لمؤشر المزامنة المحلي: {cursorDate && Number.isFinite(Date.parse(cursorDate)) ? new Date(cursorDate).toLocaleString('ar-YE') : 'غير متاح'}</p>
    {failed && <p role="alert" className="mt-2 text-sm">تعذر قراءة حالة المزامنة المحلية.</p>}
    {((summary?.total ?? 0) > 0 || (intentCount ?? 0) > 0) && <p role="status" className="mt-3 rounded-xl border border-notice-200 bg-notice-50 px-3 py-2 text-sm leading-6 text-notice-900">توجد عمليات محلية لم يكتمل التحقق من نتائجها. لا تمسح بيانات الموقع أو تغيّر الجهاز قبل إكمال المزامنة ومراجعة العمليات؛ قد تفقد ما لم يصل إلى الخادم.</p>}
    <p className="mt-2 text-sm text-[var(--ds-muted)]">لا يثبت اتصال الشبكة أو خلو القائمة اكتمال المزامنة السحابية. راجع شريط حالة المزامنة في مساحة العمل عند الحاجة.</p>
  </section>
}

function ScopedSettingsScreen({ store, authorizedStores = [store], onStoreChange, onMembershipChanged, themeMode, onThemeChange, layoutMode, onLayoutModeChange, onSignOut, accountAccess, onOpenActivation }: Props) {
  const inventoryPreferences = useInventoryPreferences(store.id)
  const availableSections = sections.filter(section=>section.id !== 'inventory-settings' || store.activity !== 'pharmacy').map(section=>section.id==='daily-reminders' && store.activity!=='pharmacy'?{...section,description:'نص رسائل الديون عبر واتساب أو SMS'}:section)
  const saleLayout = useSaleLayout(store.id)
  const expiryNoticeDays = useExpiryNoticeDays(store.id)
  const productPageSize = useProductPageSize(store.id)
  const tableShortcutCount = useTableShortcutCount(store.id)
  function saveDisplayOption(work: () => void) {
    setError(''); setSuccess('')
    try { work(); setSuccess('تم حفظ تفضيل العرض لهذا المحل على هذا الجهاز.') }
    catch { setError('تعذر حفظ تفضيل العرض. لم يتغير الاختيار المحفوظ.') }
  }
  function changeSaleLayout(value: SaleLayout) {
    setError('')
    setSuccess('')
    try {
      saveSaleLayout(store.id, value)
      setSuccess('تم حفظ طريقة عرض البيع لهذا المحل على هذا الجهاز.')
    } catch { setError('تعذر حفظ طريقة العرض على الجهاز. لم يتغير الاختيار المحفوظ.') }
  }
  const [activeSection, setActiveSection] = useState<SectionId | null>(null)
  const [settingsSearch, setSettingsSearch] = useState('')
  const directory = directoryGroups.map(group => ({
    ...group,
    results: group.sections.flatMap(id => availableSections.filter(section =>
      section.id === id && sectionKey(section.label + ' ' + section.description).includes(sectionKey(settingsSearch))
    )),
  })).filter(group => group.results.length > 0)
  const focusTarget = useRef<string | null>(null)
  const activeInfo = sections.find(section => section.id === activeSection)
  function openSection(id: SectionId) {
    focusTarget.current = id
    setActiveSection(id)
  }
  function returnToDirectory() {
    focusTarget.current = 'settings-search'
    setActiveSection(null)
  }
  useLayoutEffect(() => {
    const id = focusTarget.current
    if (!id) return
    focusTarget.current = null
    const target = document.getElementById(id)
    if (!target) return
    if (target instanceof HTMLDetailsElement) target.open = true
    if (!(target instanceof HTMLInputElement)) target.setAttribute('tabindex', '-1')
    target.scrollIntoView({ block: 'start' })
    target.focus({ preventScroll: true })
  }, [activeSection])
  const [showAdvancedReports, setShowAdvancedReports] = useReportDetails(store.id)
  const [palette, setPalette] = useState(() => document.documentElement.dataset.palette || 'emerald')
  const motion = useMotionEnabled()
  const systemReducedMotion = useSystemReducedMotion()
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
  const stores = authorizedStores.filter(item => item.onboardingCompleted === true)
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
  const [backupReminder, setBackupReminder] = useState(() => {
    try {
      const lastBackup = localStorage.getItem('last-backup-date')
      return !lastBackup || Date.now() - new Date(lastBackup).getTime() > 7 * 24 * 60 * 60 * 1000
    } catch { return true }
  })
  const [debtReminderTemplate, setDebtReminderTemplate] = useState(() => getDebtReminderTemplate(store.id))
  const [logoBusy,setLogoBusy] = useState(false)
  const [scannerSample,setScannerSample] = useState('')
  const [scannerResult,setScannerResult] = useState('')
  const [printPreferences, setPrintPreferences] = useState<PrintPreferences>(() => getPrintPreferences(store.id))
  const [savedPrintPreferences,setSavedPrintPreferences] = useState<PrintPreferences>(()=>getPrintPreferences(store.id))
  const printDraftChanged = JSON.stringify(printPreferences) !== JSON.stringify(savedPrintPreferences)
  const [templateError, setTemplateError] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  const portableFileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let active = true
    if (navigator.storage?.persisted) {
      void navigator.storage.persisted().then(value => { if (active) setPersistentStorage(value) }).catch(() => { /* No persistence status available. */ })
    }
    return () => { active = false }
  }, [])

  async function switchStore(next: Store) {
    const authorized = authorizedStores.find(item => item.id === next.id)
    if (!authorized) return
    setDebtReminderTemplate(getDebtReminderTemplate(authorized.id))
    const preferences=getPrintPreferences(authorized.id)
    setPrintPreferences(preferences)
    setSavedPrintPreferences(preferences)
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


  async function chooseReceiptLogo(file: File) {
    if (logoBusy) return
    setLogoBusy(true);setError('');setSuccess('')
    let bitmap: ImageBitmap | undefined
    try {
      if (!['image/png','image/jpeg','image/webp'].includes(file.type) || file.size>2*1024*1024) throw new Error('اختر صورة PNG أو JPEG أو WebP لا تتجاوز 2 ميجابايت.')
      bitmap=await createImageBitmap(file)
      if (!bitmap.width || !bitmap.height) throw new Error('تعذر قراءة أبعاد الصورة.')
      const scale=Math.min(1,320/Math.max(bitmap.width,bitmap.height))
      const canvas=document.createElement('canvas')
      canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale))
      const ctx=canvas.getContext('2d')
      if(!ctx)throw new Error('تعذر تجهيز الشعار على هذا الجهاز.')
      ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height)
      const logo=canvas.toDataURL('image/jpeg',0.82)
      if(!receiptLogo({...DEFAULT_PRINT_PREFERENCES,receiptLogo:logo}))throw new Error('تعذر تجهيز الشعار بالحجم المسموح.')
      setPrintPreferences(current=>({...current,receiptLogo:logo}))
      setSuccess('تم تجهيز الشعار للمعاينة. اضغط حفظ إعدادات الطباعة لاعتماده.')
    } catch(caught){setError(caught instanceof Error?caught.message:'تعذر قراءة الصورة؛ لم يتغير الشعار المحفوظ.')}
    finally{bitmap?.close();setLogoBusy(false)}
  }
  function saveCurrentPrintPreferences() {
    setSuccess('');setError('')
    try {
      savePrintPreferences(store.id, printPreferences)
      const saved=getPrintPreferences(store.id)
      setSavedPrintPreferences(saved);setPrintPreferences(saved)
      setSuccess('تم حفظ إعدادات الطباعة لهذا المحل على هذا الجهاز.')
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'تعذر حفظ إعدادات الطباعة') }
  }
  function printTestReceipt() {
    const win = window.open('', '_blank', 'width=420,height=640')
    if (!win) { setError('المتصفح منع فتح نموذج الطباعة التجريبي'); return }
    const printCss = buildReceiptPrintCss(printPreferences)
    const footer = receiptFooter(printPreferences, defaultReceiptFooter(store.activity))
    win.document.write(`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>نموذج طباعة</title><style>${printCss}</style></head><body>
      ${receiptLogo(printPreferences) ? `<img class="receipt-logo" alt="شعار المحل" src="${receiptLogo(printPreferences)}">` : ''}<h1>${escapeHtml(store.name)}</h1>${receiptContactLines(printPreferences).map(line=>`<p class="muted">${escapeHtml(line)}</p>`).join('')}<p class="muted">نموذج تجريبي لإعداد الطابعة</p>
      <table><thead><tr><th>البيان</th><th>الكمية</th><th>المبلغ</th></tr></thead><tbody><tr><td>صنف تجريبي</td><td>1 حبة</td><td>1,000 ر.ي</td></tr></tbody></table>
      <div class="totals"><div class="line grand"><span>الإجمالي</span><strong>1,000 ر.ي</strong></div></div>
      ${footer ? `<p class="muted receipt-custom-footer">${escapeHtml(footer)}</p>` : ''}
      <div class="actions"><button onclick="window.print()">طباعة النموذج</button><button onclick="window.close()">إغلاق</button></div>
    </body></html>`)
    win.document.close()
  }

  function resetPrintPreferences() {
    const defaults = { ...DEFAULT_PRINT_PREFERENCES }
    try {
      savePrintPreferences(store.id, defaults)
      setPrintPreferences(defaults)
      setSavedPrintPreferences(defaults)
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
        window.setTimeout(() => window.location.reload(), 1200)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذرت استعادة النسخة')
    } finally {
      setRestoring(false)
    }
  }

  return (
    <main dir="rtl" className={`page-settings mx-auto w-full max-w-6xl px-3 py-5 sm:px-5 md:px-8 ${store.activity !== 'restaurant' ? 'retail-layout-refined' : ''}`}>
      <header data-market="settings" className="settings-center-hero">
        <DepthIcon icon={Settings} kind="brand" size="feature" />
        <div className="min-w-0"><p>ضبط المحل والحساب</p><h1>الإعدادات</h1></div>
      </header>
      {!activeSection ? <>
        <div className="settings-current-store"><StoreIcon size={19} aria-hidden="true" /><div><strong>{store.name}</strong><span>{activityPresentation[store.activity].label} · {({owner:'مالك',manager:'مدير',cashier:'كاشير'})[store.role]}</span></div></div>
        <label className="settings-search-label" htmlFor="settings-search"><Search size={19} aria-hidden="true" /><input id="settings-search" type="search" value={settingsSearch} onChange={event=>setSettingsSearch(event.target.value)} placeholder="ابحث في الإعدادات" aria-label="ابحث في الإعدادات" /></label>
        <nav aria-label="أقسام الإعدادات" className="settings-directory settings-center-directory">
          {directory.map(group => <section key={group.title} className="market-settings-group">
            <h2>{group.title}</h2>
            {group.results.map(({id,label,description,Icon,kind})=><div key={id} className="settings-directory-card">
            <button type="button" aria-label={label} aria-controls={id} onClick={()=>openSection(id)} className="settings-directory-action">
              <DepthIcon icon={Icon} kind={kind} size="nav" />
              <span className="settings-directory-copy"><strong>{label}</strong><span>{description}</span></span>
              <ChevronLeft className="settings-directory-arrow" size={19} aria-hidden="true" />
            </button>
            {id === 'appearance-settings' && <div className="settings-palette-preview" role="group" aria-label="اختيار لون الهوية مباشرة">
              {([{id:'emerald',label:'زمردي'},{id:'ocean',label:'أزرق محيطي'},{id:'violet',label:'بنفسجي'},{id:'sapphire',label:'ياقوتي'}] as const).map(item=><button key={item.id} type="button" aria-label={'لون '+item.label} aria-pressed={palette===item.id} onClick={()=>choosePalette(item.id)}><span style={{backgroundColor:'var(--palette-'+item.id+')'}}>{palette===item.id && <Check size={19} aria-hidden="true" />}</span><small>{item.label}</small></button>)}
            </div>}
          </div>)}
          </section>)}
        </nav>
        {!directory.length && <div role="status" className="ui-surface p-4">لا توجد إعدادات مطابقة. جرّب كلمة أخرى.
          <button type="button" className="ui-button ui-button-secondary w-full mt-3" onClick={() => {
            setSettingsSearch('')
            document.getElementById('settings-search')?.focus()
          }}>مسح البحث</button>
        </div>}
      </> : <div className="settings-detail-heading">
        <button type="button" className="ui-button ui-button-secondary" onClick={returnToDirectory}><ArrowRight size={18} aria-hidden="true" /> جميع الإعدادات</button>
        <span>{activeInfo?.label}</span>
      </div>}
      <div className="settings-detail" hidden={activeSection !== 'appearance-settings'}>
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
        {layoutMode && onLayoutModeChange && <fieldset><legend className="mb-2 text-sm font-bold">هيئة العرض على هذا الجهاز</legend><div className="settings-layout-options">
          <button type="button" aria-pressed={layoutMode==='phone'} className={'ui-button '+(layoutMode==='phone'?'ui-button-primary':'ui-button-secondary')} onClick={()=>onLayoutModeChange('phone')}><Smartphone size={18} aria-hidden="true" />هاتف</button>
          <button type="button" aria-pressed={layoutMode==='desktop'} className={'ui-button '+(layoutMode==='desktop'?'ui-button-primary':'ui-button-secondary')} onClick={()=>onLayoutModeChange('desktop')}><Monitor size={18} aria-hidden="true" />كمبيوتر</button>
        </div></fieldset>}
        <p className="text-sm text-[var(--ds-muted)]">تفضيلات المظهر والعرض محفوظة على هذا الجهاز.</p>
        <div className="appearance-preference"><label htmlFor="appearance-motion">الحركات الفنية</label><input id="appearance-motion" type="checkbox" checked={motion} aria-describedby={systemReducedMotion ? 'appearance-motion-system-note' : undefined} onChange={event => chooseDisplay('motion', event.target.checked ? 'on' : 'off')} /></div>
        {systemReducedMotion && <p id="appearance-motion-system-note" role="status" className="text-sm leading-6 text-[var(--ds-muted)]">تقليل الحركة مفعّل في إعدادات الجهاز؛ ستبقى الحركات مخفّفة حتى عند تفعيل هذا الخيار. نحفظ اختيارك لوقت تغيير إعداد الجهاز.</p>}
        <div className="appearance-preference"><label htmlFor="appearance-text">تكبير النصوص</label><input id="appearance-text" type="checkbox" checked={largeText} onChange={event => chooseDisplay('textSize', event.target.checked ? 'large' : 'normal')} /></div>
        <button type="button" className="ui-button ui-button-secondary" onClick={() => { choosePalette('emerald'); chooseDisplay('motion','on'); chooseDisplay('textSize','normal'); onThemeChange?.('system') }}>استعادة المظهر الافتراضي</button>
      </details>
      </div>
      <div className="settings-detail" hidden={activeSection !== 'report-details-settings'}>
      <section id="report-details-settings" className="ui-surface mt-4 p-4">
        <h2 className="font-bold">عرض التقارير والملخصات</h2>
        <div className="mt-3 rounded-xl border border-[var(--ds-line)] bg-[var(--ds-surface-soft)] p-3 text-sm">
          <p className="font-bold">الفترة التجارية اليومية · 12 منتصف الليل</p>
          <p className="mt-1 text-[var(--ds-muted)]">تبدأ إحصائيات اليوم الجديد تلقائياً بتوقيت اليمن. لا يُفترض عدّ النقد ولا يُنشأ إقفال مالي تلقائي. مطابقة الصندوق من شاشة الصندوق.</p>
        </div>
        <div className="appearance-preference mt-3"><label htmlFor="advanced-report-details">إظهار التفاصيل المالية والمخزون المتقدمة</label><input id="advanced-report-details" type="checkbox" checked={showAdvancedReports} onChange={event => setShowAdvancedReports(event.target.checked)} /></div>
        <p className="mt-2 text-xs text-[var(--ds-muted)]">يطبق الاختيار على الرئيسية والتقارير لهذا المحل على هذا الجهاز. تبقى الملخصات الأساسية متاحة.</p>
      </section>
      </div>
      <div className="settings-detail" hidden={activeSection !== 'shop-settings'}>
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
          <div className="block text-sm font-semibold text-slate-700">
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
      </div>
      <section id="sale-settings" className="settings-detail ui-surface p-4 mt-4" hidden={activeSection !== 'sale-settings'}>
        <h2 className="font-bold">طريقة عرض البيع</h2>
        <p className="mt-2 text-sm text-[var(--ds-muted)]">اختر الطريقة التي تسهل إضافة الأصناف ومراجعة الفاتورة. يُحفظ الاختيار لهذا المحل على هذا الجهاز فقط.</p>
        <fieldset className="settings-choice-list mt-4">
          <legend className="sr-only">تخطيط شاشة البيع</legend>
          {([
            ['auto','تلقائي (التصميم الحالي)','يحافظ على طريقة العرض الحالية حسب المساحة.'],
            ['split','عرض متجاور','الأصناف والفاتورة جنباً إلى جنب عندما تتوفر مساحة كافية.'],
            ['stack','عرض متتابع','الأصناف أولاً، ثم الفاتورة أسفلها.'],
          ] as const).map(([value,label,description])=><label key={value} className="settings-choice-row">
            <input type="radio" name="sale-layout" value={value} checked={saleLayout===value} onChange={()=>changeSaleLayout(value)} />
            <span><strong>{label}</strong><small>{description}</small></span>
          </label>)}
        </fieldset>
        <p className="mt-3 text-sm text-[var(--ds-muted)]">على الهاتف الضيق يبقى العرض متتابعاً لضمان قراءة الأسعار واستخدام الأزرار. لا يغيّر هذا الإعداد الأسعار أو الدفع أو ضوابط حفظ الفواتير.</p>
        <button type="button" className="ui-button ui-button-secondary mt-4" disabled={saleLayout==='auto'} onClick={()=>changeSaleLayout('auto')}>استعادة العرض الافتراضي</button>
        {store.activity === 'restaurant' ? <div className="settings-extra-control">
          <h3 className="font-bold">اختصارات الطاولات</h3>
          <p className="text-sm text-[var(--ds-muted)]">حدد عدد أزرار الطاولات السريعة. يبقى إدخال أي رقم طاولة يدوياً والسفري والتوصيل متاحاً، ولا يتغير أي طلب محفوظ.</p>
          <label className="block font-bold">عدد اختصارات الطاولات
            <select className="ui-field mt-2" value={tableShortcutCount} onChange={event=>saveDisplayOption(()=>saveTableShortcutCount(store.id,Number(event.target.value) as TableShortcutCount))}>
              {TABLE_SHORTCUT_COUNTS.map(value=><option key={value} value={value}>{value} طاولات</option>)}
            </select>
          </label>
          <button type="button" className="ui-button ui-button-secondary" disabled={tableShortcutCount===6} onClick={()=>saveDisplayOption(()=>saveTableShortcutCount(store.id,6))}>استعادة 6 طاولات سريعة</button>
        </div> : store.activity !== 'pharmacy' && <div className="settings-extra-control">
          <h3 className="font-bold">عرض قائمة المنتجات</h3>
          <p className="text-sm text-[var(--ds-muted)]">اختر عدد المنتجات المعروضة في الدفعة الأولى وعند الضغط على عرض المزيد. البحث يشمل كل المنتجات مهما كان العدد المختار.</p>
          <label className="block font-bold">عدد المنتجات في كل دفعة
            <select className="ui-field mt-2" value={productPageSize} onChange={event=>saveDisplayOption(()=>saveProductPageSize(store.id,Number(event.target.value) as ProductPageSize))}>
              {PRODUCT_PAGE_SIZES.map(value=><option key={value} value={value}>{value} صنفاً</option>)}
            </select>
          </label>
          <button type="button" className="ui-button ui-button-secondary" disabled={productPageSize===24} onClick={()=>saveDisplayOption(()=>saveProductPageSize(store.id,24))}>استعادة 24 صنفاً</button>
        </div>}
      </section>
      {store.activity !== 'pharmacy' && <section id="inventory-settings" className="settings-detail ui-surface p-4 mt-4" hidden={activeSection !== 'inventory-settings'}>
        <h2 className="font-bold">المخزون والجرد</h2>
        <p className="mt-2 text-sm text-[var(--ds-muted)]">تفضيلات محلية لهذا المحل على هذا الجهاز. لا تتغير أرصدة المخزون أو أسعار التكلفة أو الأصناف المحفوظة.</p>
        <div className="settings-extra-control">
          <label className="block font-bold">عرض المخزون عند فتحه
            <select className="ui-field mt-2" value={inventoryPreferences.filter} onChange={event=>saveDisplayOption(()=>saveInventoryPreferences(store.id,{filter:event.target.value as StockFilter}))}>
              <option value="all">جميع الأصناف</option><option value="attention">الأصناف التي تحتاج متابعة</option><option value="low">الأصناف الناقصة</option><option value="empty">الأصناف النافدة</option>
            </select>
          </label>
          <p className="text-sm text-[var(--ds-muted)]">يمكنك اختيار أي فلتر آخر داخل المخزون. روابط النواقص تظل تعمل وفق الفلتر المطلوب.</p>
          <label className="block font-bold">ترتيب قائمة المخزون
            <select className="ui-field mt-2" value={inventoryPreferences.sort} onChange={event=>saveDisplayOption(()=>saveInventoryPreferences(store.id,{sort:event.target.value as StockSort}))}>
              <option value="original">الترتيب الحالي</option><option value="name">حسب الاسم</option><option value="attention">النافد ثم الناقص ثم باقي الأصناف</option>
            </select>
          </label>
        </div>
        <form className="settings-extra-control" key={inventoryPreferences.reorder} onSubmit={event=>{
          event.preventDefault()
          const raw=String(new FormData(event.currentTarget).get('suggested-reorder')??'').trim()
          if (!/^\d+$/.test(raw) || Number(raw)>MAX_SUGGESTED_REORDER) {setError('أدخل حداً صحيحاً من صفر إلى مليون. لم يتغير الحد المحفوظ.');setSuccess('');return}
          saveDisplayOption(()=>saveInventoryPreferences(store.id,{reorder:Number(raw)}))
        }}>
          <h3 className="font-bold">حد تنبيه النقص المقترح</h3>
          <label className="block font-bold">حد النقص الافتراضي للأصناف الجديدة
            <input name="suggested-reorder" type="number" min={0} max={MAX_SUGGESTED_REORDER} step={1} required className="ui-field mt-2" defaultValue={inventoryPreferences.reorder} />
          </label>
          <p className="text-sm text-[var(--ds-muted)]">يملأ الحد المقترح في نموذج الصنف الجديد بالوحدة الأساسية (حبة أو جرام). راجعه قبل حفظ الصنف. لا يعدل حدود الأصناف الموجودة أو الاستيراد.</p>
          <button type="submit" className="ui-button ui-button-primary">حفظ حد النقص المقترح</button>
        </form>
        <button type="button" className="ui-button ui-button-secondary mt-4" onClick={()=>saveDisplayOption(()=>saveInventoryPreferences(store.id,{filter:'all',sort:'original',reorder:0}))}>استعادة إعدادات المخزون الافتراضية</button>
      </section>}
      <div className="settings-detail" hidden={activeSection !== 'print-settings'}>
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
        <div className="settings-extra-control">
          <h3 className="font-bold">شعار الفاتورة</h3>
          <p className="text-sm text-[var(--ds-muted)]">صورة محلية لفواتير العملاء المطبوعة أو المحفوظة من نافذة الطباعة، لا تغير شعار التطبيق أو هوية المحل. تشمل ملف PDF المباشر لفاتورة البيع العامة، ولا تشمل تذكرة المطبخ.</p>
          <label className="block font-bold">اختيار شعار الفاتورة
            <input type="file" accept="image/png,image/jpeg,image/webp" className="ui-field mt-2" disabled={logoBusy} onChange={event=>{const file=event.target.files?.[0];event.target.value='';if(file)void chooseReceiptLogo(file)}} />
          </label>
          {logoBusy && <p role="status">جارٍ تجهيز الصورة...</p>}
          <button type="button" className="ui-button ui-button-secondary" disabled={logoBusy || !receiptLogo(printPreferences)} onClick={()=>setPrintPreferences(current=>({...current,receiptLogo:undefined}))}>إزالة الشعار</button>
        </div>
        <div className="settings-extra-control">
          <h3 className="font-bold">بيانات التواصل على الفاتورة</h3>
          <p className="text-sm text-[var(--ds-muted)]">بيانات اختيارية لفواتير العملاء المطبوعة على هذا الجهاز، وتظهر عند مشاركة فاتورة البيع العامة بصيغة PDF. لا تغير اسم المحل أو هوية الحساب المعتمدة. تترك الحقول الفارغة مخفية.</p>
          <label className="block font-bold">هاتف المحل على الفاتورة
            <input className="ui-field mt-2" type="tel" dir="ltr" maxLength={MAX_RECEIPT_PHONE_LENGTH} value={printPreferences.receiptPhone??''} onChange={event=>setPrintPreferences(current=>({...current,receiptPhone:event.target.value}))} />
          </label>
          <label className="block font-bold">عنوان المحل على الفاتورة
            <input className="ui-field mt-2" maxLength={MAX_RECEIPT_ADDRESS_LENGTH} value={printPreferences.receiptAddress??''} onChange={event=>setPrintPreferences(current=>({...current,receiptAddress:event.target.value}))} />
          </label>
        </div>
        <div className="settings-extra-control">
          <h3 className="font-bold">عبارة أسفل الفاتورة</h3>
          <p className="text-sm text-[var(--ds-muted)]">تظهر العبارة في فواتير البيع المطبوعة وإيصال المطعم للعميل. اتركها فارغة لإخفائها. تظهر العبارة المخصصة أيضاً في ملف PDF لفاتورة البيع العامة. لا تغير مستندات الحسابات أو تذاكر المطبخ.</p>
          <label className="block font-bold">نص تذييل الفاتورة
            <input className="ui-field mt-2" maxLength={MAX_RECEIPT_FOOTER_LENGTH} value={printPreferences.receiptFooter ?? defaultReceiptFooter(store.activity)} onChange={event=>setPrintPreferences(current=>({...current,receiptFooter:event.target.value}))} />
          </label>
          <button type="button" className="ui-button ui-button-secondary" onClick={()=>setPrintPreferences(current=>({...current,receiptFooter:defaultReceiptFooter(store.activity)}))}>استعادة العبارة الافتراضية</button>
          <div className="settings-receipt-stage">
            <p className="text-sm font-bold">معاينة تجريبية · {printPreferences.paperWidth === 'a4' ? 'A4' : printPreferences.paperWidth === '58mm' ? '58 مم' : '80 مم'}</p>
            <div className="settings-receipt-sample" data-paper={printPreferences.paperWidth} data-font={printPreferences.fontSize}>
              {receiptLogo(printPreferences) && <img className="settings-receipt-logo" src={receiptLogo(printPreferences)} alt="شعار المحل" />}<strong>{store.name}</strong>{receiptContactLines(printPreferences).map((line,index)=><p key={index} className="settings-receipt-contact">{line}</p>)}<p>فاتورة تجريبية</p>
              <div className="settings-receipt-line"><span>صنف تجريبي × 1</span><b>1,000 ر.ي</b></div>
              <div className="settings-receipt-line"><b>الإجمالي</b><b>1,000 ر.ي</b></div>
              {receiptFooter(printPreferences,defaultReceiptFooter(store.activity)) && <p className="settings-receipt-footer">{receiptFooter(printPreferences,defaultReceiptFooter(store.activity))}</p>}
            </div>
            <p className="text-sm text-[var(--ds-muted)]">معاينة تقريبية؛ استخدم طباعة النموذج للتحقق من المقاس الفعلي.</p>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <p className="w-full text-sm text-[var(--ds-muted)]" role="status">{printDraftChanged?'توجد تعديلات غير محفوظة. المعاينة تعرض المسودة، والفواتير الفعلية تستخدم آخر إعداد محفوظ.':'إعدادات الطباعة المعروضة مطابقة للإعدادات المحفوظة.'}</p>
          <button type="button" className="ui-button ui-button-primary" disabled={logoBusy} onClick={saveCurrentPrintPreferences}>حفظ إعدادات الطباعة</button>
          <button type="button" className="ui-button ui-button-secondary" disabled={logoBusy || !printDraftChanged} onClick={()=>{setPrintPreferences(savedPrintPreferences);setError('');setSuccess('تم تجاهل مسودة الطباعة دون تغيير الإعدادات المحفوظة.')}}>تجاهل تعديلات الطباعة غير المحفوظة</button>
          <button type="button" className="ui-button ui-button-secondary" onClick={printTestReceipt}>طباعة نموذج تجريبي</button>
          <button type="button" className="ui-button ui-button-secondary" disabled={logoBusy} onClick={resetPrintPreferences}>إعادة الإعدادات الافتراضية</button>
        </div>
        <form className="settings-extra-control" onSubmit={event=>{event.preventDefault();setScannerResult(scannerSample.trim())}}>
          <h3 className="font-bold">اختبار قراءة الباركود</h3>
          <p className="text-sm text-[var(--ds-muted)]">ضع المؤشر داخل الحقل واقرأ رمزاً بالماسح المقترن كلوحة مفاتيح، أو أدخله يدوياً ثم اضغط اختبار القراءة. هذا الاختبار لا يضيف صنفاً ولا يسجل بيعاً ولا يثبت اتصال جهاز فعلي.</p>
          <label className="block font-bold">رمز اختبار القارئ
            <input className="ui-field mt-2" dir="ltr" maxLength={200} autoComplete="off" value={scannerSample} onChange={event=>{setScannerSample(event.target.value);setScannerResult('')}} />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="ui-button ui-button-primary" disabled={!scannerSample.trim()}>اختبار القراءة</button>
            <button type="button" className="ui-button ui-button-secondary" onClick={()=>{setScannerSample('');setScannerResult('')}}>مسح الاختبار</button>
          </div>
          {scannerResult && <p role="status" className="break-all">النص المستلم: <bdi>{scannerResult}</bdi> · {scannerResult.length} حرفاً</p>}
        </form>
        <p className="mt-3 text-xs leading-6 text-slate-500">قارئ الباركود USB أو Bluetooth يعمل عند إقرانه بوضع لوحة المفاتيح (HID). أما الطابعة فتظهر ضمن خيارات الطباعة التي يوفرها نظام الهاتف أو الكمبيوتر؛ لا يرسل التطبيق أوامر تشغيل مباشرة إلى الطابعة.</p>
      </section>
      </div>
      <div className="settings-detail" hidden={activeSection !== 'staff-access'}>
      <section id="staff-access" className="ui-surface p-4"><h2 className="font-bold">الموظفون والصلاحيات</h2><p className="mt-2 text-sm">دورك في المحل: {({owner:'مالك',manager:'مدير',cashier:'كاشير'})[store.role]}</p><p className="mt-2 text-sm text-[var(--ds-muted)]">تغيير العضوية يخضع للتحقق من الخادم، ولا يمكن تعديل دور الحساب محلياً.</p></section>
      {store.syncStatus === 'linked' && store.role === 'owner' && <StaffMembershipsPanel key={store.id} store={store} />}
      {onMembershipChanged && (store.cacheAccess?.userId ?? store.ownerUserId) && <StaffInvitationsPanel userId={(store.cacheAccess?.userId ?? store.ownerUserId)!} onChanged={onMembershipChanged} />}

      </div>
      <div className="settings-detail" hidden={activeSection !== 'backup-center'}>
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
      </div>
      <div className="settings-detail" hidden={activeSection !== 'daily-reminders'}>
      <section id="daily-reminders" className="mt-5 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_10px_28px_rgba(16,36,58,0.04)] sm:p-6 dark:border-slate-700 dark:bg-ds-surface">
        {store.activity === 'pharmacy' && <div className="mb-5">
          <h2 className="font-bold">متابعة صلاحية الأدوية</h2>
          <p className="mt-2 text-sm text-[var(--ds-muted)]">حدد مدة مؤشر قرب انتهاء الصلاحية في الرئيسية ورابط متابعة التشغيلات. تبقى جميع الفلاتر والتنبيهات المتعلقة بالمنتهي والمحجوز متاحة، ولا يتغير السماح بالصرف.</p>
          <label className="block font-bold mt-3">مدة متابعة قرب انتهاء الصلاحية
            <select className="ui-field mt-2" value={expiryNoticeDays} onChange={event=>saveDisplayOption(()=>saveExpiryNoticeDays(store.id,Number(event.target.value) as ExpiryNoticeDays))}>
              {EXPIRY_NOTICE_DAYS.map(value=><option key={value} value={value}>{value} يوماً</option>)}
            </select>
          </label>
          <button type="button" className="ui-button ui-button-secondary mt-3" disabled={expiryNoticeDays===30} onClick={()=>saveDisplayOption(()=>saveExpiryNoticeDays(store.id,30))}>استعادة مدة 30 يوماً</button>
          <p className="mt-2 text-sm text-[var(--ds-muted)]">هذا تخصيص للعرض داخل التطبيق، وليس إرسال تنبيه خارجي تلقائي.</p>
          <hr className="my-5 border-[var(--ds-line)]" />
        </div>}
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
            setSuccess('');setError('')
            try {
              saveDebtReminderTemplate(store.id, DEBT_REMINDER_DEFAULT_TEMPLATE)
              setDebtReminderTemplate(DEBT_REMINDER_DEFAULT_TEMPLATE)
              setTemplateError('')
              setSuccess('تمت استعادة رسالة التذكير الافتراضية وحفظها لهذا المحل')
            } catch(caught) {
              setTemplateError(caught instanceof Error?caught.message:'تعذر استعادة رسالة التذكير. لم تتغير الرسالة المحفوظة.')
            }
          }}>استعادة رسالة «السلام عليكم» الافتراضية</button>
        </div>
      </section>

      </div>
      <div className="settings-detail" hidden={activeSection !== 'backup-center'}>
      <section id="backup-center" className="mt-5 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_10px_28px_rgba(16,36,58,0.04)] sm:p-6 dark:border-slate-700 dark:bg-ds-surface">
        <div className="settings-section-heading"><h2 className="font-bold">النسخ الاحتياطي</h2><p>صدّر نسخة آمنة أو افحص ملفاً قبل استيراده.</p></div>
        {backupReminder && (
          <p className="mt-3 rounded-xl border border-notice-300 bg-notice-50 px-3 py-2 text-sm text-notice-900">
            تذكير: يُفضل عمل نسخة احتياطية الآن وحفظها خارج المتصفح.
          </p>
        )}
        <p className="mt-2 rounded-xl border border-notice-200 bg-notice-50 px-3 py-2 text-sm leading-6 text-notice-900">المزامنة ليست نسخة احتياطية مستقلة. عند فقدان الجهاز قد تضيع العمليات التي لم تصل إلى الخادم. احتفظ بنسخة حديثة خارج الجهاز، وانتبه إلى أن نسخة استعادة الجهاز نفسه لا تُستورد على جهاز مختلف.</p>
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

      </div>
      <div className="settings-detail" hidden={activeSection !== 'data-protection'}>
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

      </div>
      <div className="settings-detail" id="sync-settings" hidden={activeSection !== 'sync-settings'}>
        {activeSection === 'sync-settings' && <SyncStatusPanel store={store} />}
      </div>
      <section className="settings-detail ui-surface p-4" id="account-settings" hidden={activeSection !== 'account-settings'}>
        <h2 className="font-bold">الحساب والأمان</h2>
        <p className="mt-2 text-sm">{store.name} · {({owner:'مالك',manager:'مدير',cashier:'كاشير'})[store.role]}</p>
        <p className="mt-2 text-sm text-[var(--ds-muted)]">إدارة صلاحية الحساب والاشتراك تتم عبر مسار التحقق المعتمد. لا يمكن تغيير صلاحية الحساب محلياً.</p>
        <div className="settings-extra-control">
          <h3 className="font-bold">الاشتراك والتجربة</h3>
          {accountAccess?.isAllowed ? <dl className="settings-status-grid">
            <div><dt>آخر حالة متحقق منها</dt><dd>{accountAccess.accessMode==='trial'?'تجربة مجانية':'اشتراك فعّال'}</dd></div>
            <div><dt>الأيام المتبقية عند التحقق</dt><dd>{accountAccess.remainingDays}</dd></div>
            {accountAccess.subscriptionUntil && <div><dt>نهاية الاشتراك</dt><dd>{new Date(accountAccess.subscriptionUntil).toLocaleDateString('ar-YE')}</dd></div>}
          </dl> : <p className="text-sm text-[var(--ds-muted)]">حالة الاشتراك غير متاحة هنا. لا يُستنتج منها السماح بالدخول.</p>}
          {onOpenActivation && <button type="button" className="ui-button ui-button-primary" onClick={onOpenActivation}>تفعيل أو تمديد الاشتراك</button>}
          <p className="text-sm text-[var(--ds-muted)]">الاشتراك الشهري 30 يوماً والسنوي 365 يوماً حسب الكود الصادر من الإدارة. لا يوجد خصم تلقائي، ولا يتم تعديل الصلاحية من إعدادات الجهاز.</p>
        </div>
        {onSignOut && <button type="button" className="ui-button ui-button-secondary mt-4 w-full" onClick={onSignOut}>إنهاء الجلسة وتسجيل الخروج</button>}
      </section>
      {error && <p className="mt-4 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-200" role="alert">{error}</p>}
      {success && <p role="status" className="mt-4 rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{success}</p>}
    </main>
  )
}
