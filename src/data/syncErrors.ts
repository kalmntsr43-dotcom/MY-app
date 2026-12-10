export type SyncFailureCategory = 'business_conflict' | 'transient' | 'permanent'

export interface ClassifiedSyncFailure {
  category: SyncFailureCategory
  message: string
}

function errorFields(error: unknown): Record<string, unknown> {
  if (error instanceof Error) return error as Error & Record<string, unknown>
  return error && typeof error === 'object' ? error as Record<string, unknown> : {}
}

export function syncFailureMessage(error: unknown): string {
  const fields = errorFields(error)
  const candidates = [fields.message, fields.details, fields.hint]
    .filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
  if (candidates.length) return candidates.join(' | ').slice(0, 500)
  return String(error || 'sync_failed').slice(0, 500)
}

export function classifySyncFailure(error: unknown): ClassifiedSyncFailure {
  const fields = errorFields(error)
  const message = syncFailureMessage(error)
  const normalized = message.toLowerCase()
  const code = typeof fields.code === 'string' ? fields.code.toUpperCase() : ''
  const status = typeof fields.status === 'number' ? fields.status : undefined

  const businessMarkers = [
    'catalog_conflict_product_changed_on_another_device',
    'insufficient_stock', 'stock_conflict', 'stock_changed', 'stale_stock',
    'insufficient_cash', 'cash_balance_conflict', 'debt_conflict',
    'already_returned', 'return_exceeds', 'already_cancelled',
    'expected_system_quantity', 'business_conflict',
    'المخزون غير كاف', 'كمية المخزون تغيرت', 'تعارض المخزون',
    'رصيد الصندوق غير كاف', 'تغير رصيد الدين', 'تم إرجاع الكمية',
    'تم إلغاء الفاتورة مسبقاً', 'تجاوز قيمة المرتجع',
    'لا تطابق الدفتر المحلي', 'تغير هذا المنتج من جهاز آخر',
  ]
  if (businessMarkers.some((marker) => normalized.includes(marker))) {
    return { category: 'business_conflict', message }
  }

  if (status === 408 || status === 425 || status === 429 || (status !== undefined && status >= 500) ||
      /^(08|40|53|54|55|57|58|XX)/.test(code) ||
      ['network', 'fetch failed', 'timeout', 'timed out', 'connection reset', 'temporarily unavailable', 'service unavailable']
        .some((marker) => normalized.includes(marker))) {
    return { category: 'transient', message }
  }

  if (/^(22|23|42)/.test(code) || code === '42501' ||
      ['غير صالح', 'لا يطابق', 'غير مدعوم', 'يفتقد', 'لا يحتوي', 'مفتاح المزامنة مستخدم']
        .some((marker) => message.includes(marker))) {
    return { category: 'permanent', message }
  }

  // Unknown errors remain retryable: an unrecognized server response must not
  // be converted into a terminal business decision without evidence.
  return { category: 'transient', message }
}
