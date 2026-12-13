export const DEBT_REMINDER_DEFAULT_TEMPLATE = 'السلام عليكم {customerName}، نذكّرك بأن الرصيد المستحق لدى {storeName} هو {balance}. إذا كنت قد سددت مؤخراً فتجاهل هذه الرسالة، وشكراً لك.'

export const DEBT_REMINDER_REQUIRED_TOKENS = ['{customerName}', '{storeName}', '{balance}'] as const
const DEBT_REMINDER_MAX_LENGTH = 500
const TOKEN_PATTERN = /\{([^{}]+)\}/g

function storageKey(storeId: string): string {
  return `daftar-debt-reminder-template:${storeId}`
}

export function getDebtReminderTemplate(storeId: string): string {
  try {
    if (!storeId.trim()) return DEBT_REMINDER_DEFAULT_TEMPLATE
    const saved=localStorage.getItem(storageKey(storeId))
    return saved && !validateDebtReminderTemplate(saved) ? saved : DEBT_REMINDER_DEFAULT_TEMPLATE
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
  if (!storeId.trim()) throw new Error('معرف المحل غير صالح؛ لم نحفظ نص التذكير.')
  const error = validateDebtReminderTemplate(template)
  if (error) throw new Error(error)
  localStorage.setItem(storageKey(storeId), template.trim())
}

export function buildDebtReminderMessage(template: string, values: {
  customerName: string
  storeName: string
  balance: string
}): string {
  // Substitute only the original template tokens, never tokens appearing in customer or shop names.
  return template.replace(/\{(customerName|storeName|balance)\}/g,(_token,key: keyof typeof values)=>values[key])
}
