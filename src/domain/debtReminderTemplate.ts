export const DEBT_REMINDER_DEFAULT_TEMPLATE = 'السلام عليكم {customerName}، نذكّرك بأن الرصيد المستحق لدى {storeName} هو {balance}. إذا كنت قد سددت مؤخراً فتجاهل هذه الرسالة، وشكراً لك.'

export const DEBT_REMINDER_REQUIRED_TOKENS = ['{customerName}', '{storeName}', '{balance}'] as const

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
  const missing = DEBT_REMINDER_REQUIRED_TOKENS.filter((token) => !template.includes(token))
  if (missing.length) return 'لا تحذف المتغيرات الثابتة: اسم العميل، اسم المحل، والمبلغ المستحق.'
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
