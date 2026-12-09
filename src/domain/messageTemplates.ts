export type MessageTemplateCategory = 'debt_reminder' | 'payment_thanks' | 'order_status' | 'general_notice'

export interface MessageTemplate {
  id: string
  title: string
  category: MessageTemplateCategory
  body: string
  createdAt: string
  updatedAt: string
}

export interface MessageTemplateWorkspace {
  version: 1
  templates: MessageTemplate[]
}

export type MessageToken =
  | 'customerName'
  | 'storeName'
  | 'balance'
  | 'paidAmount'
  | 'orderNumber'
  | 'orderStatus'
  | 'customText'
  | 'date'

export type MessageValues = Partial<Record<MessageToken, string>>

export const MESSAGE_TEMPLATE_DEFAULTS: MessageTemplate[] = [
  {
    id: 'builtin-debt-reminder',
    title: 'تذكير بدين عميل',
    category: 'debt_reminder',
    body: 'السلام عليكم {customerName}، نذكّرك بأن الرصيد المستحق لدى {storeName} هو {balance}. إذا كنت قد سددت مؤخراً فتجاهل هذه الرسالة، وشكراً لك.',
    createdAt: '',
    updatedAt: '',
  },
  {
    id: 'builtin-payment-thanks',
    title: 'شكر على السداد',
    category: 'payment_thanks',
    body: 'شكراً لك {customerName} على سداد مبلغ {paidAmount} لدى {storeName}. نقدر ثقتك وتعاملك معنا.',
    createdAt: '',
    updatedAt: '',
  },
  {
    id: 'builtin-order-status',
    title: 'إشعار حالة طلب',
    category: 'order_status',
    body: 'مرحباً {customerName}، طلبك رقم {orderNumber} لدى {storeName} أصبح الآن: {orderStatus}. شكراً لثقتك بنا.',
    createdAt: '',
    updatedAt: '',
  },
  {
    id: 'builtin-general-notice',
    title: 'تنبيه عام',
    category: 'general_notice',
    body: 'عميلنا العزيز {customerName}، {customText} — {storeName}',
    createdAt: '',
    updatedAt: '',
  },
]

const allowedTokens = new Set<MessageToken>([
  'customerName', 'storeName', 'balance', 'paidAmount',
  'orderNumber', 'orderStatus', 'customText', 'date',
])
const tokenPattern = /\{([^{}]+)\}/g
const maxTemplateLength = 1000

function storageKey(storeId: string): string {
  return `daftar-message-templates-v1:${storeId}`
}

export function emptyMessageTemplateWorkspace(): MessageTemplateWorkspace {
  return { version: 1, templates: [] }
}

export function validateMessageTemplate(template: Pick<MessageTemplate, 'title' | 'category' | 'body'>): string | null {
  if (!template.title.trim()) return 'اكتب اسماً واضحاً للقالب.'
  if (!['debt_reminder', 'payment_thanks', 'order_status', 'general_notice'].includes(template.category)) {
    return 'نوع القالب غير معروف.'
  }
  if (!template.body.trim()) return 'اكتب نص الرسالة أولاً.'
  if (template.body.length > maxTemplateLength) return 'الحد الأقصى لنص الرسالة 1000 حرف.'
  const unsupported = [...template.body.matchAll(tokenPattern)]
    .map((match) => match[1])
    .find((token) => !allowedTokens.has(token as MessageToken))
  if (unsupported) return `المتغير {${unsupported}} غير مدعوم. استخدم المتغيرات الموضحة في الصفحة.`
  const plainText = template.body.replace(tokenPattern, '')
  if (plainText.includes('{') || plainText.includes('}')) return 'صيغة أحد المتغيرات غير مكتملة أو غير صحيحة.'
  return null
}

export function getMessageTemplateTokens(body: string): MessageToken[] {
  return [...new Set([...body.matchAll(tokenPattern)]
    .map((match) => match[1])
    .filter((token): token is MessageToken => allowedTokens.has(token as MessageToken)))]
}

export function getMissingMessageValues(body: string, values: MessageValues): MessageToken[] {
  return getMessageTemplateTokens(body).filter((token) => !String(values[token] ?? '').trim())
}

export function renderMessageTemplate(body: string, values: MessageValues): string {
  return body.replace(tokenPattern, (match, token: string) => {
    if (!allowedTokens.has(token as MessageToken)) return match
    return String(values[token as MessageToken] ?? '').trim() || `【${tokenLabel(token as MessageToken)}】`
  })
}

export function tokenLabel(token: MessageToken): string {
  const labels: Record<MessageToken, string> = {
    customerName: 'اسم العميل',
    storeName: 'اسم المحل',
    balance: 'المبلغ المستحق',
    paidAmount: 'مبلغ السداد',
    orderNumber: 'رقم الطلب',
    orderStatus: 'حالة الطلب',
    customText: 'نص التنبيه',
    date: 'التاريخ',
  }
  return labels[token]
}

export function readMessageTemplateWorkspace(storeId: string): MessageTemplateWorkspace {
  if (!storeId.trim()) throw new Error('معرّف المحل غير صالح.')
  let raw: string | null
  try {
    raw = localStorage.getItem(storageKey(storeId))
  } catch {
    throw new Error('تعذرت قراءة قوالب الرسائل من هذا الجهاز.')
  }
  if (raw === null) return emptyMessageTemplateWorkspace()
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error('ملف قوالب الرسائل تالف. لم نحذفه أو نستبدله؛ احتفظنا بالبيانات الأصلية.')
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('بنية قوالب الرسائل غير صالحة. لم يتم تغيير البيانات المحفوظة.')
  }
  const workspace = parsed as Partial<MessageTemplateWorkspace>
  if (workspace.version !== 1 || !Array.isArray(workspace.templates)) {
    throw new Error('إصدار قوالب الرسائل غير مدعوم. لم يتم تغيير البيانات المحفوظة.')
  }
  const ids = new Set<string>()
  for (const template of workspace.templates) {
    if (!template || typeof template.id !== 'string' || !template.id ||
        ids.has(template.id) || template.id.startsWith('builtin-') ||
        typeof template.title !== 'string' || typeof template.body !== 'string' ||
        typeof template.category !== 'string' ||
        typeof template.createdAt !== 'string' || typeof template.updatedAt !== 'string') {
      throw new Error('توجد قوالب محفوظة بمعرّفات أو بيانات غير صالحة.')
    }
    const validation = validateMessageTemplate(template)
    if (validation) throw new Error(validation)
    ids.add(template.id)
  }
  return workspace as MessageTemplateWorkspace
}

export function saveMessageTemplate(
  storeId: string,
  workspace: MessageTemplateWorkspace,
  input: Pick<MessageTemplate, 'title' | 'category' | 'body'>,
  templateId?: string,
  now = new Date().toISOString(),
): MessageTemplateWorkspace {
  if (!storeId.trim()) throw new Error('معرّف المحل غير صالح.')
  const validation = validateMessageTemplate(input)
  if (validation) throw new Error(validation)
  const existing = templateId ? workspace.templates.find((item) => item.id === templateId) : undefined
  if (templateId && !existing) throw new Error('القالب المحفوظ المطلوب تعديله غير موجود.')
  const template: MessageTemplate = {
    id: existing?.id ?? crypto.randomUUID(),
    title: input.title.trim(),
    category: input.category,
    body: input.body.trim(),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  }
  const next = {
    ...workspace,
    version: 1 as const,
    templates: existing
      ? workspace.templates.map((item) => item.id === existing.id ? template : item)
      : [template, ...workspace.templates],
  }
  try {
    localStorage.setItem(storageKey(storeId), JSON.stringify(next))
  } catch {
    throw new Error('تعذر حفظ القالب على هذا الجهاز. تحقق من مساحة التخزين.')
  }
  return next
}
