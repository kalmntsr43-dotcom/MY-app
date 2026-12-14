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
    'inventory_day_closed',
    'supplier_invoice_reference_conflict',
    'opening_debt_party_missing_or_unsafe_balance',
    'catalog_conflict_product_changed_on_another_device',
    'product_variant_concurrency_guard_required',
    'insufficient_stock',
    'insufficient_aggregate_stock',
    'insufficient_variant_stock',
    'stock_conflict',
    'stock_changed',
    'stale_stock',
    'insufficient_cash',
    'cash_balance_conflict',
    'debt_conflict',
    'already_returned',
    'return_exceeds',
    'return_quantity_exceeds_',
    'cash_refund_exceeds_',
    'cash_return_exceeds_',
    'credit_return_exceeds_',
    'stock_value_insufficient_',
    'purchase_stock_cannot_be_reversed',
    'purchase_variant_stock_cannot_be_reversed',
    'purchase_products_have_later_stock_movements_cannot_cancel',
    'sale_debt_changed_',
    'purchase_debt_changed_',
    'debt_not_open_or_not_owned_by_party',
    'payment_exceeds_debt_remaining',
    'customer_debt_changed_',
    'supplier_debt_changed_',
    'already_cancelled',
    'product_unavailable',
    'variant_unavailable',
    'sale_not_found_or_not_returnable',
    'purchase_not_found_or_not_returnable',
    'sale_not_found_or_already_cancelled',
    'purchase_not_found_or_already_cancelled',
    'sale_has_returns_cannot_cancel',
    'purchase_has_returns_cannot_cancel',
    'sale_debt_has_payments_cannot_cancel',
    'purchase_debt_has_payments_cannot_cancel',
    'expected_system_quantity',
    'stock_count_system_quantity_differs',
    'stock_count_result_differs',
    'damage_cost_differs',
    'business_conflict',
    'المخزون غير كاف',
    'كمية المخزون تغيرت',
    'تعارض المخزون',
    'رصيد الصندوق غير كاف',
    'تغير رصيد الدين',
    'تم إرجاع الكمية',
    'تم إلغاء الفاتورة مسبقاً',
    'تجاوز قيمة المرتجع',
    'لا تطابق الدفتر المحلي',
    'تغير هذا المنتج من جهاز آخر',
  ]
  if (businessMarkers.some((marker) => normalized.includes(marker))) {
    return { category: 'business_conflict', message }
  }

  if (
    status === 408 || status === 425 || status === 429 || (status !== undefined && status >= 500) ||
    /^(08|40|53|54|55|57|58|XX)/.test(code) ||
    ['network', 'fetch failed', 'timeout', 'timed out', 'connection reset', 'temporarily unavailable', 'service unavailable']
      .some((marker) => normalized.includes(marker))
  ) {
    return { category: 'transient', message }
  }

  const permanentMarkers = [
    'authentication_required',
    'store_access_denied',
    '_role_not_allowed',
    'invalid_',
    'idempotency_key_reused_with_different_payload',
    'product_not_found_in_store',
    'sale_line_not_found',
    'purchase_line_not_found',
    'sale_return_variant_not_found',
    'purchase_return_variant_not_found',
    'damage_record_not_found_after_rpc',
    'stock_count_record_not_found_after_rpc',
    'damage_stock_movement_not_found',
    'stock_count_movement_not_found',
    'stock_count_product_not_found',
    'customer_not_in_store',
    'supplier_not_in_store',
    'unit_not_compatible_with_product',
    'damage_identity_mapping_conflict',
    'stock_count_identity_mapping_conflict',
    'damage_stock_movement_mapping_conflict',
    'stock_count_movement_mapping_conflict',
    'customer_balance_inconsistent_',
    'supplier_balance_inconsistent_',
    'invalid_outstanding_',
  ]
  if (
    /^(22|23|28|42)/.test(code) || code === '42501' ||
    permanentMarkers.some((marker) => normalized.includes(marker)) ||
    ['غير صالح', 'لا يطابق', 'غير مدعوم', 'يفتقد', 'لا يحتوي', 'مفتاح المزامنة مستخدم']
      .some((marker) => message.includes(marker))
  ) {
    return { category: 'permanent', message }
  }

  // Unknown errors remain retryable: an unrecognized server response must not
  // be converted into a terminal business decision without evidence.
  return { category: 'transient', message }
}
