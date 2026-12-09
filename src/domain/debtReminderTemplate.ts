import '../phase2-settings.css'\n\nexport const DEBT_REMINDER_DEFAULT_TEMPLATE = 'السلام عليكم أستاذ/ة {customerName}، نحب تذكيركم بأن المبلغ المتبقي عليكم لدى {storeName} هو {balance}. إذا تم السداد مؤخراً فنرجو تجاهل الرسالة، ولكم جزيل الشكر.'

export const DEBT_REMINDER_REQUIRED_TOKENS = ['{customerName}', '{storeName}', '{balance}'] as const
const DEBT_REMINDER_MAX_LENGTH = 500
const TOKEN_PATTERN = /\{([^{}]+)\}/g

function storageKey(storeId: string): string {
  return `daftar-debt-reminder-template:${storeId}`
}

export function getDebtReminderTemplate(storeId: string): string {
  try {
    return localStorage.getItem(storageKey(storeId)) || DEBT_REMINDER_DEFAULT_TEMPLATE
  } catch {
    return DEBT_REMINDER_DEFAULT_TEMPLATE
  }
}

export function validateDebtReminderTemplate(template: string): string | null {
  if (!template.trim()) return 'اكتب نص التذكير أولاً.'
  if (template.length > DEBT_REMINDER_MAX_LENGTH) return 'نص التذكير طويل جداً؛ الحد الأقصى 500 حرف.'
  const missing = DEBT_REMINDER_REQUIRED_TOKENS.filter((token) => !template.includes(token))
  if (missing.length) return 'لا تحذف المتغيرات الثابتة: اسم العميل، اسم المحل، والمبلغ المستحق.'
  const allowed = new Set<string>(DEBT_REMINDER_REQUIRED_TOKENS)
  const unsupported = [...template.matchAll(TOKEN_PATTERN)]
    .map((match) => match[0])
    .find((token) => !allowed.has(token))
  if (unsupported) return `المتغير ${unsupported} غير مدعوم. استخدم المتغيرات الثلاثة الموضحة فقط.`
  return null
}

export function saveDebtReminderTemplate(storeId: string, template: string): void {
  const error = validateDebtReminderTemplate(template)
  if (error) throw new Error(error)
  localStorage.setItem(storageKey(storeId), template.trim())
}

export function buildDebtReminderMessage(template: string, values: {
  customerName: string
  storeName: string
  balance: string
}): string {
  return template
    .replaceAll('{customerName}', values.customerName)
    .replaceAll('{storeName}', values.storeName)
    .replaceAll('{balance}', values.balance)
}
