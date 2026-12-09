import { useEffect, useId, useMemo, useState } from 'react'

interface Props {
  scopeId: string
  fieldKey: string
  label: string
  value: string
  options?: string[]
  placeholder?: string
  onChange: (value: string) => void
}

function storageKey(scopeId: string, fieldKey: string) {
  return `daftar-al-mahall-custom-choices-v1:${scopeId}:${fieldKey}`
}

function normalizeChoice(value: string) {
  return value.trim().replace(/\s+/g, ' ')
}

function choiceKey(value: string) {
  return normalizeChoice(value).toLocaleLowerCase()
}

function uniqueChoices(values: unknown[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const item of values) {
    if (typeof item !== 'string') continue
    const clean = normalizeChoice(item)
    const key = choiceKey(clean)
    if (!key || seen.has(key)) continue
    seen.add(key)
    result.push(clean)
  }
  return result
}

function readSavedChoices(scopeId: string, fieldKey: string): string[] {
  try {
    const raw = window.localStorage.getItem(storageKey(scopeId, fieldKey))
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const cleaned = uniqueChoices(parsed)
    if (JSON.stringify(parsed) !== JSON.stringify(cleaned)) {
      try { window.localStorage.setItem(storageKey(scopeId, fieldKey), JSON.stringify(cleaned)) } catch { /* Keep the cleaned in-memory list if storage is read-only. */ }
    }
    return cleaned
  } catch {
    return []
  }
}

const COMMON_SUGGESTIONS: Record<string, string[]> = {
  brand: ['بدون علامة تجارية', 'محلي', 'مستورد'],
  material: ['قطن', 'جلد', 'قماش', 'بلاستيك', 'زجاج', 'ستانلس'],
  season: ['صيفي', 'شتوي', 'طوال العام'],
  shoeType: ['رياضي', 'رسمي', 'يومي', 'مدرسي'],
  concentration: ['EDP', 'EDT', 'مركز', 'خفيف'],
  scentFamily: ['شرقي', 'زهري', 'خشبي', 'حمضي'],
  condition: ['جديد', 'مستعمل', 'مجدد'],
  capacity: ['250 مل', '500 مل', '1 لتر', '2 لتر'],
  packaging: ['كرتون', 'دستة', 'ربطة', 'حبة'],
  storage: ['64GB', '128GB', '256GB', '512GB'],
  warrantyProvider: ['ضمان الوكيل', 'ضمان المحل', 'بدون ضمان'],
}

export function ChoiceOrCreate({
  scopeId,
  fieldKey,
  label,
  value,
  options = [],
  placeholder = 'اختر من القائمة أو أضف خياراً جديداً',
  onChange,
}: Props) {
  const selectId = useId()
  const [savedChoices, setSavedChoices] = useState<string[]>(() => readSavedChoices(scopeId, fieldKey))
  const [creating, setCreating] = useState(false)
  const [newChoice, setNewChoice] = useState('')
  const [managing, setManaging] = useState(false)
  const [editingChoice, setEditingChoice] = useState<string | null>(null)
  const [editingValue, setEditingValue] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    setSavedChoices(readSavedChoices(scopeId, fieldKey))
    setCreating(false)
    setNewChoice('')
    setManaging(false)
    setEditingChoice(null)
    setError('')
  }, [scopeId, fieldKey])

  const allChoices = useMemo(() => {
    const combined = [...options, ...(COMMON_SUGGESTIONS[fieldKey] ?? []), ...savedChoices, ...(value ? [value] : [])]
    return uniqueChoices(combined)
  }, [fieldKey, options, savedChoices, value])

  function persistChoices(next: string[]) {
    const cleaned = uniqueChoices(next)
    try {
      window.localStorage.setItem(storageKey(scopeId, fieldKey), JSON.stringify(cleaned))
      setSavedChoices(cleaned)
      setError('')
      return true
    } catch {
      setError('تعذر حفظ التغييرات على هذا الجهاز. تحقق من إعدادات المتصفح ومساحة التخزين.')
      return false
    }
  }

  function saveChoice() {
    const next = normalizeChoice(newChoice)
    if (!next) {
      setError('اكتب الخيار أولاً.')
      return
    }
    const existing = allChoices.find((item) => choiceKey(item) === choiceKey(next))
    if (existing) {
      onChange(existing)
      setCreating(false)
      setNewChoice('')
      setError('هذا الخيار موجود بالفعل؛ تم اختياره دون إنشاء نسخة مكررة.')
      return
    }
    if (persistChoices([...savedChoices, next])) {
      onChange(next)
      setCreating(false)
      setNewChoice('')
    }
  }

  function renameChoice(previous: string) {
    const next = normalizeChoice(editingValue)
    if (!next) {
      setError('لا يمكن حفظ خيار فارغ.')
      return
    }
    const duplicate = allChoices.find((item) => choiceKey(item) === choiceKey(next) && choiceKey(item) !== choiceKey(previous))
    if (duplicate) {
      setError(`هذا الاسم مستخدم بالفعل ضمن القائمة: ${duplicate}`)
      return
    }
    const updated = savedChoices.map((item) => choiceKey(item) === choiceKey(previous) ? next : item)
    if (persistChoices(updated)) {
      if (choiceKey(value) === choiceKey(previous)) onChange(next)
      setEditingChoice(null)
      setEditingValue('')
    }
  }

  function deleteChoice(choice: string) {
    if (!window.confirm(`حذف الخيار المحفوظ «${choice}» من هذه القائمة على هذا الجهاز؟ لن تتغير المنتجات التي سبق حفظها.`)) return
    const updated = savedChoices.filter((item) => choiceKey(item) !== choiceKey(choice))
    if (persistChoices(updated)) {
      setEditingChoice(null)
      setEditingValue('')
      // Keep a currently selected value visible in this form; deletion only removes it from saved suggestions.
    }
  }

  return (
    <div className="block min-w-0">
      <label htmlFor={selectId} className="mb-1.5 block text-sm font-bold text-[#172B3A] dark:text-slate-200">{label}</label>
      <select
        id={selectId}
        className="min-h-12 w-full rounded-xl border border-[#DCE3EA] bg-white px-3 text-sm text-[#172B3A] outline-none transition focus:border-[#C94D0B] focus:ring-4 focus:ring-orange-500/10 dark:border-slate-700 dark:bg-[#0f2a47] dark:text-slate-100"
        value={value}
        onChange={(event) => { onChange(event.target.value); setError('') }}
      >
        <option value="">{placeholder}</option>
        {allChoices.map((choice) => <option key={choice} value={choice}>{choice}</option>)}
      </select>

      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" onClick={() => { setCreating((current) => !current); setNewChoice(''); setError('') }} className="min-h-10 rounded-lg border border-dashed border-[#C94D0B]/50 bg-[#FFF1E8]/60 px-3 text-xs font-bold text-[#A33E08] dark:border-orange-300/30 dark:bg-orange-300/5 dark:text-orange-200">
          {creating ? 'إغلاق إضافة خيار' : '＋ إضافة خيار جديد'}
        </button>
        {savedChoices.length > 0 && (
          <button type="button" onClick={() => { setManaging((current) => !current); setEditingChoice(null); setError('') }} className="min-h-10 rounded-lg border border-[#DCE3EA] bg-white px-3 text-xs font-bold text-slate-600 dark:border-slate-700 dark:bg-[#0f2a47] dark:text-slate-200">
            {managing ? 'إغلاق إدارة الخيارات' : `إدارة الخيارات المحفوظة (${savedChoices.length})`}
          </button>
        )}
      </div>

      {creating && (
        <div className="mt-2 rounded-xl border border-dashed border-[#C94D0B]/40 bg-[#FFF1E8]/60 p-3 dark:border-orange-300/30 dark:bg-orange-300/5">
          <input
            autoFocus
            className="min-h-12 w-full rounded-lg border border-[#DCE3EA] bg-white px-3 text-sm text-[#172B3A] outline-none focus:border-[#C94D0B] dark:border-slate-700 dark:bg-[#0b2035] dark:text-slate-100"
            value={newChoice}
            maxLength={80}
            placeholder={`اكتب ${label} الجديد`}
            onChange={(event) => { setNewChoice(event.target.value); setError('') }}
            onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); saveChoice() } }}
          />
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" onClick={saveChoice} className="min-h-10 rounded-lg bg-[#C94D0B] px-4 text-xs font-bold text-white">حفظ واستخدام</button>
            <button type="button" onClick={() => { setCreating(false); setNewChoice(''); setError('') }} className="min-h-10 rounded-lg border border-[#DCE3EA] bg-white px-4 text-xs font-bold text-slate-600 dark:border-slate-700 dark:bg-[#0f2a47] dark:text-slate-200">إلغاء</button>
          </div>
          <p className="mt-2 text-[11px] leading-5 text-slate-500 dark:text-slate-400">يُحفظ الخيار على هذا الجهاز لهذا المحل وهذا الحقل فقط.</p>
        </div>
      )}

      {managing && (
        <div className="mt-2 rounded-xl border border-[#DCE3EA] bg-[#F7F9FB] p-3 dark:border-slate-700 dark:bg-[#122337]">
          <p className="mb-2 text-xs font-bold text-[#0F2A47] dark:text-slate-100">الخيارات المخصصة المحفوظة</p>
          <ul className="space-y-2">
            {savedChoices.map((choice) => (
              <li key={choice} className="flex flex-wrap items-center gap-2 rounded-lg bg-white p-2 dark:bg-[#0b2035]">
                {editingChoice === choice ? (
                  <>
                    <input aria-label={`تعديل ${choice}`} className="min-h-10 min-w-0 flex-1 rounded-lg border border-[#DCE3EA] bg-white px-2 text-sm dark:border-slate-700 dark:bg-[#0f2a47] dark:text-slate-100" maxLength={80} value={editingValue} onChange={(event) => { setEditingValue(event.target.value); setError('') }} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); renameChoice(choice) } }} />
                    <button type="button" onClick={() => renameChoice(choice)} className="min-h-10 rounded-lg bg-[#C94D0B] px-3 text-xs font-bold text-white">حفظ</button>
                    <button type="button" onClick={() => { setEditingChoice(null); setEditingValue(''); setError('') }} className="min-h-10 rounded-lg border border-[#DCE3EA] px-3 text-xs font-bold text-slate-600 dark:border-slate-700 dark:text-slate-200">إلغاء</button>
                  </>
                ) : (
                  <>
                    <span className="min-w-0 flex-1 break-words text-sm text-[#172B3A] dark:text-slate-100">{choice}</span>
                    <button type="button" onClick={() => { setEditingChoice(choice); setEditingValue(choice); setError('') }} className="min-h-10 rounded-lg border border-[#DCE3EA] px-3 text-xs font-bold text-slate-600 dark:border-slate-700 dark:text-slate-200">تعديل</button>
                    <button type="button" onClick={() => deleteChoice(choice)} className="min-h-10 rounded-lg border border-red-200 px-3 text-xs font-bold text-red-700 dark:border-red-900 dark:text-red-300">حذف</button>
                  </>
                )}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[11px] leading-5 text-slate-500 dark:text-slate-400">حذف الخيار من القائمة لا يحذف المنتجات أو القيم التي سبق حفظها فيها.</p>
        </div>
      )}

      {error && <p role="alert" className="mt-2 text-xs font-semibold text-red-700 dark:text-red-300">{error}</p>}
    </div>
  )
}
