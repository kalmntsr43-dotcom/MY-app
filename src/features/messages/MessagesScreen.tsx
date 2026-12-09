import { useMemo, useState } from 'react'
import { Bell, Copy, MessageCircle, Save, Smartphone } from 'lucide-react'
import { normalizeYemenPhone } from '../../domain/phone'
import {
  MESSAGE_TEMPLATE_DEFAULTS,
  getMessageTemplateTokens,
  getMissingMessageValues,
  readMessageTemplateWorkspace,
  renderMessageTemplate,
  saveMessageTemplate,
  tokenLabel,
  validateMessageTemplate,
  type MessageTemplate,
  type MessageTemplateCategory,
  type MessageTemplateWorkspace,
  type MessageToken,
  type MessageValues,
} from '../../domain/messageTemplates'
import type { Store } from '../../domain/types'

interface Props { store: Store }

const categoryLabels: Record<MessageTemplateCategory, string> = {
  debt_reminder: 'تذكير بدين',
  payment_thanks: 'شكر على السداد',
  order_status: 'حالة طلب',
  general_notice: 'تنبيه عام',
}
const inputClass = 'min-h-12 w-full rounded-xl border border-slate-200 bg-white px-3 text-base font-semibold text-slate-800 outline-none focus:border-[#e8590c] focus:ring-2 focus:ring-orange-100'
const buttonClass = 'inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-4 text-sm font-extrabold transition disabled:cursor-not-allowed disabled:opacity-45'

function loadWorkspace(storeId: string): { workspace: MessageTemplateWorkspace; error: string } {
  try {
    return { workspace: readMessageTemplateWorkspace(storeId), error: '' }
  } catch (caught) {
    return {
      workspace: { version: 1, templates: [] },
      error: caught instanceof Error ? caught.message : 'تعذر قراءة القوالب المحفوظة.',
    }
  }
}

export function MessagesScreen({ store }: Props) {
  const [initialLoad] = useState(() => loadWorkspace(store.id))
  const [workspace, setWorkspace] = useState<MessageTemplateWorkspace>(initialLoad.workspace)
  const [selectedId, setSelectedId] = useState(MESSAGE_TEMPLATE_DEFAULTS[0].id)
  const [title, setTitle] = useState(MESSAGE_TEMPLATE_DEFAULTS[0].title)
  const [category, setCategory] = useState<MessageTemplateCategory>(MESSAGE_TEMPLATE_DEFAULTS[0].category)
  const [body, setBody] = useState(MESSAGE_TEMPLATE_DEFAULTS[0].body)
  const [values, setValues] = useState<MessageValues>({ storeName: store.name, date: new Date().toLocaleDateString('ar-YE') })
  const [phone, setPhone] = useState('')
  const [notice, setNotice] = useState('')
  const [error, setError] = useState(initialLoad.error)

  const templates = useMemo(() => [...MESSAGE_TEMPLATE_DEFAULTS, ...workspace.templates], [workspace.templates])
  const tokens = useMemo(() => getMessageTemplateTokens(body), [body])
  const missing = useMemo(() => getMissingMessageValues(body, values), [body, values])
  const preview = useMemo(() => renderMessageTemplate(body, {
    ...values,
    storeName: store.name,
    date: values.date || new Date().toLocaleDateString('ar-YE'),
  }), [body, values, store.name])
  const normalizedPhone = normalizeYemenPhone(phone)
  const templateIssue = validateMessageTemplate({ title: title.trim() || 'قالب مؤقت', category, body })
  const canPrepare = body.trim().length > 0 && missing.length === 0 && !templateIssue

  function chooseTemplate(template: MessageTemplate) {
    setSelectedId(template.id)
    setTitle(template.title)
    setCategory(template.category)
    setBody(template.body)
    setValues((current) => ({ ...current, storeName: store.name, date: new Date().toLocaleDateString('ar-YE') }))
    setNotice('')
    setError('')
  }

  function startNewTemplate() {
    setSelectedId('new-template')
    setTitle('')
    setCategory('general_notice')
    setBody('')
    setNotice('')
    setError('')
  }

  function updateValue(token: MessageToken, value: string) {
    setValues((current) => ({ ...current, [token]: value }))
  }

  function saveTemplate() {
    setNotice('')
    setError('')
    try {
      const isCustom = workspace.templates.some((template) => template.id === selectedId)
      const next = saveMessageTemplate(store.id, workspace, { title, category, body }, isCustom ? selectedId : undefined)
      setWorkspace(next)
      const saved = isCustom ? next.templates.find((item) => item.id === selectedId) : next.templates[0]
      if (saved) {
        setSelectedId(saved.id)
        setTitle(saved.title)
        setCategory(saved.category)
        setBody(saved.body)
      }
      setNotice('تم حفظ القالب على هذا الجهاز لهذا المحل.')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر حفظ القالب.')
    }
  }

  async function copyMessage() {
    setError('')
    setNotice('')
    if (!canPrepare) {
      setError('أكمل البيانات المطلوبة في الرسالة قبل النسخ.')
      return
    }
    try {
      await navigator.clipboard.writeText(preview)
      setNotice('تم نسخ النص. راجعه قبل إرساله من تطبيقك.')
    } catch {
      setError('تعذر النسخ من المتصفح. يمكنك تحديد النص في المعاينة ونسخه يدوياً.')
    }
  }

  function openWhatsApp() {
    setError('')
    setNotice('')
    if (!canPrepare || !normalizedPhone) {
      setError('أكمل متغيرات الرسالة وأدخل رقم هاتف صالحاً قبل فتح واتساب.')
      return
    }
    const opened = window.open(`https://wa.me/${normalizedPhone}?text=${encodeURIComponent(preview)}`, '_blank')
    if (opened) {
      opened.opener = null
      setNotice('فتحنا مسودة الرسالة في واتساب. راجعها واضغط إرسال بنفسك.')
    }
    else setError('منع المتصفح فتح واتساب. انسخ الرسالة وافتح المحادثة يدوياً.')
  }

  function openSms() {
    setError('')
    setNotice('')
    if (!canPrepare || !normalizedPhone) {
      setError('أكمل متغيرات الرسالة وأدخل رقم هاتف صالحاً قبل فتح الرسائل.')
      return
    }
    window.location.href = `sms:${normalizedPhone}?body=${encodeURIComponent(preview)}`
  }

  const tokenInputs: Array<{ token: MessageToken; label: string; placeholder: string; inputMode?: 'text' | 'numeric' }> = [
    { token: 'customerName', label: 'اسم العميل', placeholder: 'اكتب اسم العميل' },
    { token: 'balance', label: 'الرصيد المستحق · ر.ي', placeholder: 'مثال: 15000', inputMode: 'numeric' },
    { token: 'paidAmount', label: 'مبلغ السداد · ر.ي', placeholder: 'مثال: 5000', inputMode: 'numeric' },
    { token: 'orderNumber', label: 'رقم الطلب', placeholder: 'مثال: 125', inputMode: 'numeric' },
    { token: 'orderStatus', label: 'حالة الطلب', placeholder: 'مثال: جاهز للاستلام' },
    { token: 'customText', label: 'نص التنبيه', placeholder: 'اكتب التنبيه الذي تريد إبلاغ العميل به' },
  ]

  return (
    <main dir="rtl" className="mx-auto w-full max-w-[1200px] space-y-4 p-3 pb-8 sm:p-5 lg:p-7">
      <header className="rounded-2xl bg-gradient-to-l from-[#0f2a47] to-[#214668] p-4 text-white shadow-sm sm:p-6">
        <div className="flex items-center gap-3">
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/10"><MessageCircle size={24} /></span>
          <div><h1 className="text-xl font-black sm:text-2xl">الرسائل والإشعارات</h1><p className="mt-1 text-sm text-white/75">جهّز رسالة واضحة، راجعها، ثم انسخها أو افتح تطبيق المراسلة بنفسك.</p></div>
        </div>
        <div className="mt-4 flex flex-wrap gap-2 text-xs font-bold">
          <span className="rounded-full bg-white/10 px-3 py-2">تذكير بالدين</span>
          <span className="rounded-full bg-white/10 px-3 py-2">شكر على السداد</span>
          <span className="rounded-full bg-white/10 px-3 py-2">حالة الطلب</span>
          <span className="rounded-full bg-white/10 px-3 py-2">تنبيه عام</span>
        </div>
      </header>

      <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm leading-6 text-amber-950">
        <strong>تنبيه:</strong> لا يوجد إرسال تلقائي أو إشعارات تعمل في الخلفية. القوالب تحفظ على هذا الجهاز فقط. فتح واتساب أو SMS يجهز مسودة، والإرسال النهائي بيدك بعد مراجعتها.
      </div>

      {notice && <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-800">{notice}</div>}
      {templateIssue && <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-bold text-amber-900">{templateIssue}</div>}
      {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-bold text-red-800">{error}</div>}

      <section className="grid gap-4 xl:grid-cols-[minmax(0,.9fr)_minmax(0,1.1fr)]">
        <div className="space-y-4">
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-black text-[#0f2a47]">اختر قالباً أو اكتب قالبك</h2>
              <button type="button" onClick={startNewTemplate} className={`${buttonClass} bg-orange-50 text-[#a8430a]`}><Bell size={16} /> قالب جديد</button>
            </div>
            <label className="mt-4 block space-y-1.5 text-sm font-bold text-slate-700">القوالب المحفوظة والبداية
              <select className={inputClass} value={selectedId} onChange={(event) => {
                const template = templates.find((item) => item.id === event.target.value)
                if (template) chooseTemplate(template)
              }}>
                {MESSAGE_TEMPLATE_DEFAULTS.map((template) => <option key={template.id} value={template.id}>{template.title} · جاهز</option>)}
                {workspace.templates.map((template) => <option key={template.id} value={template.id}>{template.title} · محفوظ</option>)}
                {selectedId === 'new-template' && <option value="new-template">قالب جديد</option>}
              </select>
            </label>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <label className="space-y-1.5 text-sm font-bold text-slate-700">اسم القالب
                <input className={inputClass} value={title} onChange={(event) => setTitle(event.target.value)} placeholder="مثال: تذكير لطيف" />
              </label>
              <label className="space-y-1.5 text-sm font-bold text-slate-700">نوع الرسالة
                <select className={inputClass} value={category} onChange={(event) => setCategory(event.target.value as MessageTemplateCategory)}>
                  {Object.entries(categoryLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>
            </div>
            <label className="mt-3 block space-y-1.5 text-sm font-bold text-slate-700">نص الرسالة
              <textarea className="min-h-36 w-full rounded-xl border border-slate-200 bg-white p-3 text-base leading-7 text-slate-800 outline-none focus:border-[#e8590c] focus:ring-2 focus:ring-orange-100" maxLength={1000} value={body} onChange={(event) => setBody(event.target.value)} placeholder="اكتب رسالتك، ويمكنك إدراج المتغيرات الموضحة أدناه." />
            </label>
            <div className="mt-2 text-xs leading-6 text-slate-500">
              المتغيرات: {(['{customerName}', '{storeName}', '{balance}', '{paidAmount}', '{orderNumber}', '{orderStatus}', '{customText}', '{date}']).map((token) => <code key={token} className="mx-1 rounded bg-slate-100 px-1.5 py-0.5">{token}</code>)}
            </div>
            <button type="button" disabled={Boolean(initialLoad.error)} onClick={saveTemplate} className={`${buttonClass} mt-4 w-full bg-[#0f2a47] text-white hover:bg-[#183a5c]`}><Save size={17} /> حفظ القالب لهذا المحل</button>
            {initialLoad.error && <p className="mt-2 text-xs leading-6 text-red-700">تم تعطيل الحفظ حفاظاً على القوالب الأصلية حتى لا تُستبدل بيانات التخزين المتعذرة قراءتها.</p>}
          </section>
        </div>

        <div className="space-y-4">
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
            <h2 className="font-black text-[#0f2a47]">بيانات الرسالة</h2>
            <p className="mt-1 text-xs leading-6 text-slate-500">أدخل البيانات التي تظهر في القالب المحدد. اسم المحل والتاريخ يضافان تلقائياً عند استخدام متغيراتهما.</p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {tokenInputs.filter((item) => tokens.includes(item.token)).map((item) => (
                <label key={item.token} className="space-y-1.5 text-sm font-bold text-slate-700">{item.label}
                  <input className={inputClass} inputMode={item.inputMode} value={values[item.token] ?? ''} onChange={(event) => updateValue(item.token, event.target.value)} placeholder={item.placeholder} />
                </label>
              ))}
              <label className="space-y-1.5 text-sm font-bold text-slate-700 sm:col-span-2">رقم الهاتف (اختياري للنسخ، مطلوب لفتح تطبيق المراسلة)
                <input className={inputClass} type="tel" inputMode="tel" value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="7XXXXXXXX" />
              </label>
            </div>
            {missing.length > 0 && <p className="mt-3 rounded-lg bg-amber-50 p-2 text-xs font-bold text-amber-800">أكمل هذه البيانات أولاً: {missing.map(tokenLabel).join('، ')}</p>}
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
            <div className="flex items-center justify-between gap-2"><h2 className="font-black text-[#0f2a47]">معاينة الرسالة النهائية</h2><span className="text-xs text-slate-400">{preview.length} حرفاً</span></div>
            <div className="mt-3 min-h-36 whitespace-pre-wrap rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm leading-8 text-slate-800">{preview || 'سيظهر نص الرسالة هنا بعد كتابته.'}</div>
            <div className="mt-3 grid gap-2 sm:grid-cols-3">
              <button type="button" disabled={!canPrepare} onClick={() => void copyMessage()} className={`${buttonClass} bg-[#0f2a47] text-white`}><Copy size={16} /> نسخ الرسالة</button>
              <button type="button" disabled={!canPrepare || !normalizedPhone} onClick={openWhatsApp} className={`${buttonClass} border border-emerald-300 bg-emerald-50 text-emerald-800`}><MessageCircle size={16} /> فتح واتساب</button>
              <button type="button" disabled={!canPrepare || !normalizedPhone} onClick={openSms} className={`${buttonClass} border border-slate-300 bg-white text-slate-700`}><Smartphone size={16} /> فتح SMS</button>
            </div>
            <p className="mt-3 text-xs leading-6 text-slate-500">هذه الإجراءات لا ترسل الرسالة تلقائياً. ستنتقل إلى التطبيق الخارجي لتراجع النص وتقرر الإرسال بنفسك.</p>
          </section>
        </div>
      </section>
    </main>
  )
}
