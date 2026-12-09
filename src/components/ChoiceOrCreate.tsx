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

function readSavedChoices(scopeId: string, fieldKey: string): string[] {
  try {
    const raw = window.localStorage.getItem(storageKey(scopeId, fieldKey))
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      : []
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

  useEffect(() => {
    setSavedChoices(readSavedChoices(scopeId, fieldKey))
  }, [scopeId, fieldKey])
  const [creating, setCreating] = useState(false)
  const [newChoice, setNewChoice] = useState('')
  const [error, setError] = useState('')

  const allChoices = useMemo(() => {
    const combined = [...options, ...(COMMON_SUGGESTIONS[fieldKey] ?? []), ...savedChoices]
    return combined.filter((item, index) =>
      item.trim() && combined.findIndex((candidate) => candidate.trim().toLocaleLowerCase() === item.trim().toLocaleLowerCase()) === index,
    )
  }, [fieldKey, options, savedChoices])

  function saveChoice() {
    const next = newChoice.trim()
    if (!next) {
      setError('اكتب الخيار أولاً.')
      return
    }
    const exists = allChoices.some((item) => item.toLocaleLowerCase() === next.toLocaleLowerCase())
    if (exists) {
      onChange(allChoices.find((item) => item.toLocaleLowerCase() === next.toLocaleLowerCase()) ?? next)
      setCreating(false)
      setNewChoice('')
      setError('')
      return
    }
    const updated = [...savedChoices, next]
    try {
      window.localStorage.setItem(storageKey(scopeId, fieldKey), JSON.stringify(updated))
      setSavedChoices(updated)
      onChange(next)
      setCreating(false)
      setNewChoice('')
      setError('')
    } catch {
      setError('تعذر حفظ الخيار على هذا الجهاز. تحقق من مساحة التخزين وإعدادات المتصفح.')
    }
  }

  return (
    <label className="block min-w-0">
      <span className="mb-1.5 block text-sm font-bold text-[#172B3A] dark:text-slate-200">{label}</span>
      <select
        className="min-h-12 w-full rounded-xl border border-[#DCE3EA] bg-white px-3 text-sm text-[#172B3A] outline-none transition focus:border-[#C94D0B] focus:ring-4 focus:ring-orange-500/10 dark:border-slate-700 dark:bg-[#0f2a47] dark:text-slate-100"
        value={creating ? '__create__' : value}
        onChange={(event) => {
          if (event.target.value === '__create__') {
            setCreating(true)
            setNewChoice('')
            setError('')
          } else {
            onChange(event.target.value)
            setCreating(false)
            setError('')
          }
        }}
      >
        <option value="">{placeholder}</option>
        {allChoices.map((choice) => <option key={choice} value={choice}>{choice}</option>)}
        <option value="__create__">＋ كتابة خيار جديد وحفظه</option>
      </select>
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
          {error && <p role="alert" className="mt-2 text-xs font-semibold text-red-700 dark:text-red-300">{error}</p>}
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" onClick={saveChoice} className="min-h-10 rounded-lg bg-[#C94D0B] px-4 text-xs font-bold text-white">حفظ وإعادة استخدام</button>
            <button type="button" onClick={() => { setCreating(false); setNewChoice(''); setError('') }} className="min-h-10 rounded-lg border border-[#DCE3EA] bg-white px-4 text-xs font-bold text-slate-600 dark:border-slate-700 dark:bg-[#0f2a47] dark:text-slate-200">إلغاء</button>
          </div>
          <p className="mt-2 text-[11px] leading-5 text-slate-500 dark:text-slate-400">يُحفظ الخيار على هذا الجهاز لهذا المحل، ويظهر في المرات القادمة.</p>
        </div>
      )}
    </label>
  )
}
