import { normalizeProductOptionals } from '../domain/productOptionals'
import { getActorBoundSupabaseClient, getSupabaseClient } from '../supabaseClient'
import { linkPendingCloudStore } from './cloudStore'
import {
  acknowledgeSyncEvent,
  claimSyncEvents,
  deferSyncEvent,
  getSyncQueueSummary,
  releaseSyncEvent,
  renewSyncEvent,
} from './syncOutbox'
import { getMissingSyncDependencies } from './syncDependencies'
import { productIds } from './syncCausality'
import { getSyncEntityMapping, saveSyncEntityMapping } from './syncEntityMap'
import { db } from './db'
import { planInvoiceMovements, resolveInvoiceMovementReceipts } from './invoiceMovementReceipts'
import type { SyncEntityType, SyncEventType, SyncOutboxRecord } from './db'
import { downloadStoreChanges } from './storeChanges'
import { applyStoreChangeTransaction } from './applyStoreChanges'
import { createStoreRestoreRequestKey, downloadStoreSnapshot } from './storeSnapshot'
import { hydrateEmptyStoreFromSnapshot } from './storeHydration'
import { assertQueuedActor, WorkspaceAccessChangedError, type LocalActorScope, type WorkspaceAccessCheck } from './workspaceStores'

const OUTBOX_LEASE_MS = 30_000
const OUTBOX_HEARTBEAT_MS = 10_000

export const SUPPORTED_SYNC_EVENTS: SyncEventType[] = [
  'cash.opening_created',
  'product.created',
  'productVariant.created',
  'productVariant.updated',
  'productVariant.archived',
  'sale.created',
  'purchase.created',
  'payment.created',
  'expense.created',
  'cash.withdrawal_created',
  'sale_return.created',
  'purchase_return.created',
  'sale.cancelled',
  'purchase.cancelled',
  'inventory.damage_created',
  'inventory.stock_count_created',
  'product.updated',
  'product.archived',
  'customer.created',
  'supplier.created',
  'debt.opening_created',
  'day_close.created',
]

export interface SyncWorkerSummary {
  claimed: number
  synced: number
  failed: number
  blockedByDependencies: number
  remaining: number
}

type JsonRecord = Record<string, unknown>
type SyncWorkerEntityType = SyncEntityType | 'dayClose'

function asRecord(value: unknown, label: string): JsonRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`بيانات ${label} غير صالحة للمزامنة.`)
  }
  return value as JsonRecord
}

function requiredString(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`بيانات المزامنة تفتقد ${label}.`)
  }
  return value
}

function requiredNumber(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`قيمة ${label} غير صالحة.`)
  }
  return value
}

export function expectedEntityType(eventType: SyncEventType): SyncWorkerEntityType {
  switch (eventType) {
    case 'product.created':
    case 'product.updated':
    case 'product.archived':
      return 'product'
    case 'productVariant.created':
    case 'productVariant.updated':
    case 'productVariant.archived':
      return 'productVariant'
    case 'customer.created':
      return 'customer'
    case 'supplier.created':
      return 'supplier'
    case 'sale.created':
      return 'sale'
    case 'purchase.created':
      return 'purchase'
    case 'payment.created':
      return 'payment'
    case 'expense.created':
      return 'expense'
    case 'cash.withdrawal_created':
      return 'cashMovement'
    case 'sale_return.created':
      return 'saleReturn'
    case 'purchase_return.created':
      return 'purchaseReturn'
    case 'sale.cancelled':
      return 'sale'
    case 'purchase.cancelled':
      return 'purchase'
    case 'inventory.damage_created':
      return 'damage'
    case 'inventory.stock_count_created':
      return 'stockCount'
    case 'debt.opening_created':
      return 'debt'
    case 'cash.opening_created':
      return 'cashAccount'
    case 'day_close.created':
      return 'dayClose'
    default:
      throw new Error('نوع حدث المزامنة غير مدعوم في هذا الإصدار.')
  }
}

function requiredInteger(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`قيمة ${label} غير صالحة.`)
  }
  return value
}

function requiredSignedInteger(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    throw new Error(`قيمة ${label} غير صالحة.`)
  }
  return value
}

async function requireRemoteId(storeId: string, entityType: SyncEntityType, localId: string, label: string): Promise<string> {
  const mapping = await getSyncEntityMapping(storeId, entityType, localId)
  if (!mapping) throw new Error(`لم يتم ربط ${label} قبل المزامنة.`)
  return mapping.remoteId
}

async function mapSaleLines(value: unknown, storeId: string): Promise<Array<Record<string, unknown>>> {
  if (!Array.isArray(value) || value.length === 0) throw new Error('فاتورة البيع لا تحتوي على أسطر.')
  return Promise.all(value.map(async (raw) => {
    const line = asRecord(raw, 'سطر البيع')
    const enteredUnit = requiredString(line.enteredUnit, 'وحدة البيع')
    const conversion = line.conversionFactorSnapshot
    if (conversion !== undefined && conversion !== null &&
        (typeof conversion !== 'number' || !Number.isSafeInteger(conversion) || conversion <= 0)) {
      throw new Error('معامل تحويل وحدة البيع غير صالح.')
    }
    return {
      line_id: requiredString(line.lineId, 'معرّف سطر البيع'),
      product_id: await requireRemoteId(storeId, 'product', requiredString(line.productId, 'معرّف منتج البيع'), 'المنتج'),
      variant_id: line.variantId ? await requireRemoteId(storeId, 'productVariant', requiredString(line.variantId, 'معرّف متغير البيع'), 'متغير المنتج') : null,
      variant_label_snapshot: typeof line.variantLabelSnapshot === 'string' ? line.variantLabelSnapshot : null,
      category_snapshot: typeof line.categorySnapshot === 'string' ? line.categorySnapshot : 'غير مصنف',
      quantity: requiredInteger(line.quantity, 'كمية البيع'),
      entered_quantity: requiredInteger(line.enteredQuantity, 'الكمية المدخلة للبيع'),
      entered_unit: enteredUnit,
      conversion_factor_snapshot: conversion ?? null,
      unit_price: requiredInteger(line.unitPrice, 'سعر وحدة البيع'),
      line_total: requiredInteger(line.lineTotal, 'إجمالي سطر البيع'),
    }
  }))
}

async function mapPurchaseLines(value: unknown, storeId: string): Promise<Array<Record<string, unknown>>> {
  if (!Array.isArray(value) || value.length === 0) throw new Error('فاتورة الشراء لا تحتوي على أسطر.')
  return Promise.all(value.map(async (raw) => {
    const line = asRecord(raw, 'سطر الشراء')
    const enteredUnit = requiredString(line.enteredUnit, 'وحدة الشراء')
    const conversion = line.conversionFactorSnapshot
    if (conversion !== undefined && conversion !== null &&
        (typeof conversion !== 'number' || !Number.isSafeInteger(conversion) || conversion <= 0)) {
      throw new Error('معامل تحويل وحدة الشراء غير صالح.')
    }
    return {
      line_id: requiredString(line.lineId, 'معرّف سطر الشراء'),
      product_id: await requireRemoteId(storeId, 'product', requiredString(line.productId, 'معرّف منتج الشراء'), 'المنتج'),
      variant_id: line.variantId ? await requireRemoteId(storeId, 'productVariant', requiredString(line.variantId, 'معرّف متغير الشراء'), 'متغير المنتج') : null,
      variant_label_snapshot: typeof line.variantLabelSnapshot === 'string' ? line.variantLabelSnapshot : null,
      quantity: requiredInteger(line.quantity, 'كمية الشراء'),
      entered_quantity: requiredInteger(line.enteredQuantity, 'الكمية المدخلة للشراء'),
      entered_unit: enteredUnit,
      conversion_factor_snapshot: conversion ?? null,
      unit_cost: requiredInteger(line.unitCost, 'تكلفة وحدة الشراء'),
      line_total: requiredInteger(line.lineTotal, 'إجمالي سطر الشراء'),
    }
  }))
}

function localDebtId(payload: JsonRecord, creditPaid: number, label: string): string | null {
  const debts = payload.debts
  if (!Array.isArray(debts)) throw new Error(`بيانات ${label} لا تحتوي على قائمة الديون.`)
  if (creditPaid === 0) {
    if (debts.length !== 0) throw new Error(`فاتورة ${label} النقدية تحتوي على دين غير متوقع.`)
    return null
  }
  if (debts.length !== 1) throw new Error(`فاتورة ${label} الآجلة يجب أن تحتوي على دين واحد.`)
  return requiredString(asRecord(debts[0], 'الدين').id, 'معرّف الدين المحلي')
}

function validateDocumentDebt(
  payload: JsonRecord,
  storeId: string,
  creditPaid: number,
  partyType: 'customer' | 'supplier',
  partyId: unknown,
  referenceId: string,
  label: string,
): string | null {
  const localId = localDebtId(payload, creditPaid, label)
  if (creditPaid === 0) return null
  const debts = payload.debts as unknown[]
  const debt = asRecord(debts[0], 'الدين المرتبط بالفاتورة')
  const expectedPartyId = requiredString(partyId, partyType === 'customer' ? 'معرّف العميل' : 'معرّف المورد')
  if (
    debt.storeId !== storeId ||
    debt.partyType !== partyType ||
    debt.partyId !== expectedPartyId ||
    debt.referenceId !== referenceId ||
    debt.originalAmount !== creditPaid ||
    debt.remainingAmount !== creditPaid ||
    debt.settled !== false
  ) {
    throw new Error(`الدين المرتبط بفاتورة ${label} لا يطابق الطرف أو المبلغ أو مرجع الفاتورة.`)
  }
  return localId
}

async function applyEvent(event: SyncOutboxRecord, verify?: WorkspaceAccessCheck, actorScope?: LocalActorScope): Promise<void> {
  const client = actorScope ? await getActorBoundSupabaseClient(actorScope.userId) : getSupabaseClient()
  const payload = asRecord(event.payload, 'الحدث')
  let functionName: string
  let args: JsonRecord
  let localId: string
  let entityType = expectedEntityType(event.eventType)
  let openingMovementId: string | undefined
  let invoiceMovementPlan: ReturnType<typeof planInvoiceMovements> | undefined

  if (event.eventType === 'inventory.damage_created') {
    const damage = asRecord(payload.damage, 'سجل التلف')
    const product = asRecord(payload.product, 'المنتج المتلف')
    localId = requiredString(damage.id, 'معرّف سجل التلف')
    const productId = requiredString(damage.productId, 'معرّف المنتج')
    const variant = damage.variantId ? asRecord(payload.variant, 'متغير المنتج المتلف') : null
    if (variant && (variant.id !== damage.variantId || variant.productId !== productId || variant.storeId !== event.storeId)) {
      throw new Error('متغير التلف لا يطابق المنتج أو المحل.')
    }
    const damageQuantity = requiredInteger(damage.quantity, 'كمية التلف')
    const damageCost = requiredInteger(damage.cost, 'تكلفة التلف')
    if (damage.storeId !== event.storeId || product.storeId !== event.storeId ||
        product.id !== productId || damage.idempotencyKey !== event.idempotencyKey) {
      throw new Error('سجل التلف لا يطابق المنتج أو المحل.')
    }
    const movements = payload.stockMovements
    if (!Array.isArray(movements) || movements.length !== 1) {
      throw new Error('سجل التلف يجب أن يحتوي على حركة مخزون واحدة.')
    }
    const movement = asRecord(movements[0], 'حركة مخزون التلف')
    if (movement.storeId !== event.storeId || movement.referenceId !== localId ||
        movement.productId !== productId || movement.variantId !== damage.variantId || movement.type !== 'damage' ||
        movement.quantityChange !== -damageQuantity || movement.costImpact !== -damageCost) {
      throw new Error('حركة المخزون لا تطابق سجل التلف.')
    }
    functionName = damage.variantId ? 'apply_inventory_damage_variant_sync_event' : 'apply_inventory_damage_sync_event'
    args = damage.variantId ? {
      p_store_id: event.storeId,
      p_local_damage_id: localId,
      p_local_stock_movement_id: requiredString(movement.id, 'معرّف حركة المخزون'),
      p_local_product_id: productId,
      p_local_variant_id: requiredString(damage.variantId, 'معرّف متغير المنتج'),
      p_date_key: requiredString(damage.dateKey, 'تاريخ التلف'),
      p_quantity: damageQuantity,
      p_expected_cost: damageCost,
      p_note: damage.note ?? null,
      p_event_key: event.idempotencyKey,
    } : {
      p_store_id: event.storeId,
      p_local_damage_id: localId,
      p_local_stock_movement_id: requiredString(movement.id, 'معرّف حركة المخزون'),
      p_local_product_id: productId,
      p_date_key: requiredString(damage.dateKey, 'تاريخ التلف'),
      p_quantity: damageQuantity,
      p_expected_cost: damageCost,
      p_note: damage.note ?? null,
      p_event_key: event.idempotencyKey,
    }
  } else if (event.eventType === 'inventory.stock_count_created') {
    const count = asRecord(payload.count, 'تسوية الجرد')
    const product = asRecord(payload.product, 'منتج الجرد')
    localId = requiredString(count.id, 'معرّف تسوية الجرد')
    const productId = requiredString(count.productId, 'معرّف منتج الجرد')
    const variant = count.variantId ? asRecord(payload.variant, 'متغير المنتج الجاري جرده') : null
    if (variant && (variant.id !== count.variantId || variant.productId !== productId || variant.storeId !== event.storeId)) {
      throw new Error('متغير الجرد لا يطابق المنتج أو المحل.')
    }
    if (count.storeId !== event.storeId || product.storeId !== event.storeId ||
        product.id !== productId || count.idempotencyKey !== event.idempotencyKey) {
      throw new Error('تسوية الجرد لا تطابق المنتج أو المحل.')
    }
    const movements = payload.stockMovements
    if (!Array.isArray(movements) || movements.length !== 1) {
      throw new Error('تسوية الجرد يجب أن تحتوي على حركة مخزون واحدة.')
    }
    const movement = asRecord(movements[0], 'حركة مخزون الجرد')
    const difference = requiredInteger(count.actualQuantity, 'الكمية الفعلية') -
      requiredSignedInteger(count.systemQuantity, 'الكمية الدفترية')
    if (movement.storeId !== event.storeId || movement.referenceId !== localId ||
        movement.productId !== productId || movement.variantId !== count.variantId || movement.type !== 'count' ||
        movement.quantityChange !== difference || movement.costImpact !== count.costImpact) {
      throw new Error('حركة المخزون لا تطابق تسوية الجرد.')
    }
    functionName = count.variantId ? 'apply_stock_count_variant_sync_event' : 'apply_stock_count_sync_event'
    args = count.variantId ? {
      p_store_id: event.storeId,
      p_local_count_id: localId,
      p_local_stock_movement_id: requiredString(movement.id, 'معرّف حركة الجرد'),
      p_local_product_id: productId,
      p_local_variant_id: requiredString(count.variantId, 'معرّف متغير المنتج'),
      p_date_key: requiredString(count.dateKey, 'تاريخ الجرد'),
      p_actual_quantity: requiredInteger(count.actualQuantity, 'الكمية الفعلية'),
      p_expected_system_quantity: requiredSignedInteger(count.systemQuantity, 'الكمية الدفترية'),
      p_expected_difference: difference,
      p_expected_cost_impact: requiredSignedInteger(count.costImpact, 'أثر تكلفة الجرد'),
      p_event_key: event.idempotencyKey,
      p_note: count.note ?? null,
    } : {
      p_store_id: event.storeId,
      p_local_count_id: localId,
      p_local_stock_movement_id: requiredString(movement.id, 'معرّف حركة الجرد'),
      p_local_product_id: productId,
      p_date_key: requiredString(count.dateKey, 'تاريخ الجرد'),
      p_actual_quantity: requiredInteger(count.actualQuantity, 'الكمية الفعلية'),
      p_expected_system_quantity: requiredSignedInteger(count.systemQuantity, 'الكمية الدفترية'),
      p_expected_difference: difference,
      p_expected_cost_impact: requiredSignedInteger(count.costImpact, 'أثر تكلفة الجرد'),
      p_event_key: event.idempotencyKey,
      p_note: count.note ?? null,
    }
  } else if (event.eventType === 'sale.cancelled') {
    const sale = asRecord(payload.sale, 'فاتورة البيع الملغاة')
    const audit = asRecord(payload.audit, 'سجل إلغاء البيع')
    localId = requiredString(sale.id, 'معرّف فاتورة البيع')
    if (sale.storeId !== event.storeId || sale.status !== 'cancelled' ||
        audit.storeId !== event.storeId || audit.action !== 'sale_cancel' ||
        audit.referenceId !== localId || audit.idempotencyKey !== event.idempotencyKey) {
      throw new Error('بيانات إلغاء البيع لا تطابق الفاتورة أو سجل التدقيق.')
    }
    functionName = 'apply_sale_cancel_sync_event'
    args = {
      p_store_id: event.storeId,
      p_local_sale_id: localId,
      p_date_key: requiredString(audit.dateKey, 'تاريخ إلغاء البيع'),
      p_reason: requiredString(audit.reason, 'سبب إلغاء البيع'),
      p_event_key: event.idempotencyKey,
    }
  } else if (event.eventType === 'purchase.cancelled') {
    const purchase = asRecord(payload.purchase, 'فاتورة الشراء الملغاة')
    const audit = asRecord(payload.audit, 'سجل إلغاء الشراء')
    localId = requiredString(purchase.id, 'معرّف فاتورة الشراء')
    if (purchase.storeId !== event.storeId || purchase.status !== 'cancelled' ||
        audit.storeId !== event.storeId || audit.action !== 'purchase_cancel' ||
        audit.referenceId !== localId || audit.idempotencyKey !== event.idempotencyKey) {
      throw new Error('بيانات إلغاء الشراء لا تطابق الفاتورة أو سجل التدقيق.')
    }
    functionName = 'apply_purchase_cancel_sync_event'
    args = {
      p_store_id: event.storeId,
      p_local_purchase_id: localId,
      p_date_key: requiredString(audit.dateKey, 'تاريخ إلغاء الشراء'),
      p_reason: requiredString(audit.reason, 'سبب إلغاء الشراء'),
      p_event_key: event.idempotencyKey,
    }
  } else if (event.eventType === 'sale_return.created') {
    const saleReturn = asRecord(payload.saleReturn, 'مرتجع البيع')
    const sale = asRecord(payload.sale, 'فاتورة البيع الأصلية')
    localId = requiredString(saleReturn.id, 'معرّف مرتجع البيع')
    const saleId = requiredString(saleReturn.saleId, 'معرّف فاتورة البيع')
    if (sale.storeId !== event.storeId || sale.id !== saleId ||
        saleReturn.storeId !== event.storeId || saleReturn.idempotencyKey !== event.idempotencyKey) {
      throw new Error('بيانات مرتجع البيع لا تطابق الفاتورة أو المحل.')
    }
    const refundMode = requiredString(saleReturn.refundMode, 'طريقة رد مبلغ المرتجع')
    if (refundMode !== 'cash' && refundMode !== 'credit') throw new Error('طريقة رد مبلغ المرتجع غير مدعومة.')
    const allowNegativeCash = refundMode === 'cash' && payload.allowNegativeCash === true
    if (payload.allowNegativeCash !== undefined && typeof payload.allowNegativeCash !== 'boolean') {
      throw new Error('سياسة الرصيد السالب للمرتجع غير صالحة.')
    }
    if (!Array.isArray(saleReturn.lines) || saleReturn.lines.length === 0) {
      throw new Error('مرتجع البيع لا يحتوي على أسطر.')
    }
    const lines = await Promise.all(saleReturn.lines.map(async (raw) => {
      const line = asRecord(raw, 'سطر مرتجع البيع')
      requiredString(line.productId, 'معرّف منتج المرتجع')
      return {
        sale_line_id: await requireRemoteId(event.storeId, 'saleLine', requiredString(line.saleLineId, 'مرجع سطر البيع الأصلي'), 'سطر فاتورة البيع الأصلي'),
        quantity: requiredInteger(line.quantity, 'كمية مرتجع البيع'),
      }
    }))
    let localDebt: string | null = null
    if (refundMode === 'credit') {
      const debts = payload.debts
      if (!Array.isArray(debts) || debts.length !== 1) {
        throw new Error('مرتجع البيع الآجل يحتاج دين العميل المرتبط بالفاتورة.')
      }
      const debt = asRecord(debts[0], 'دين العميل')
      const remainingAmount = requiredInteger(debt.remainingAmount, 'الدين المتبقي')
      if (debt.storeId !== event.storeId || debt.partyType !== 'customer' ||
          debt.partyId !== sale.customerId || debt.referenceId !== saleId ||
          requiredInteger(debt.originalAmount, 'أصل الدين') <= 0 ||
          debt.settled !== (remainingAmount === 0)) {
        throw new Error('دين العميل لا يطابق فاتورة البيع أو حالته.')
      }
      localDebt = requiredString(debt.id, 'معرّف دين العميل')
    }
    entityType = 'saleReturn'
    functionName = allowNegativeCash ? 'apply_sale_return_sync_event_with_negative_cash' : 'apply_sale_return_sync_event'
    args = {
      p_store_id: event.storeId,
      p_local_return_id: localId,
      p_local_sale_id: saleId,
      p_local_debt_id: localDebt,
      p_date_key: requiredString(saleReturn.dateKey, 'تاريخ مرتجع البيع'),
      p_refund_mode: refundMode,
      p_lines: lines,
      p_event_key: event.idempotencyKey,
      p_reason: null,
    }
  } else if (event.eventType === 'purchase_return.created') {
    const purchaseReturn = asRecord(payload.purchaseReturn, 'مرتجع الشراء')
    const purchase = asRecord(payload.purchase, 'فاتورة الشراء الأصلية')
    localId = requiredString(purchaseReturn.id, 'معرّف مرتجع الشراء')
    const purchaseId = requiredString(purchaseReturn.purchaseId, 'معرّف فاتورة الشراء')
    if (purchase.storeId !== event.storeId || purchase.id !== purchaseId ||
        purchaseReturn.storeId !== event.storeId || purchaseReturn.idempotencyKey !== event.idempotencyKey) {
      throw new Error('بيانات مرتجع الشراء لا تطابق الفاتورة أو المحل.')
    }
    if (!Array.isArray(purchaseReturn.lines) || purchaseReturn.lines.length === 0) {
      throw new Error('مرتجع الشراء لا يحتوي على أسطر.')
    }
    const lines = await Promise.all(purchaseReturn.lines.map(async (raw) => {
      const line = asRecord(raw, 'سطر مرتجع الشراء')
      requiredString(line.productId, 'معرّف منتج المرتجع')
      return {
        purchase_line_id: await requireRemoteId(event.storeId, 'purchaseLine', requiredString(line.purchaseLineId, 'مرجع سطر الشراء الأصلي'), 'سطر فاتورة الشراء الأصلي'),
        quantity: requiredInteger(line.quantity, 'كمية مرتجع الشراء'),
      }
    }))
    const debts = payload.debts
    if (!Array.isArray(debts) || debts.length > 1) throw new Error('قائمة ديون فاتورة الشراء غير صالحة.')
    if (debts.length === 1) {
      const debt = asRecord(debts[0], 'دين المورد')
      if (debt.storeId !== event.storeId || debt.partyType !== 'supplier' ||
          debt.partyId !== purchase.supplierId || debt.referenceId !== purchaseId) {
        throw new Error('دين المورد لا يطابق فاتورة الشراء.')
      }
    }
    entityType = 'purchaseReturn'
    functionName = 'apply_purchase_return_sync_event'
    args = {
      p_store_id: event.storeId,
      p_local_return_id: localId,
      p_local_purchase_id: purchaseId,
      p_date_key: requiredString(purchaseReturn.dateKey, 'تاريخ مرتجع الشراء'),
      p_settlement_mode: debts.length > 0 ? 'mixed' : 'cash',
      p_lines: lines,
      p_event_key: event.idempotencyKey,
      p_reason: null,
    }
  } else if (event.eventType === 'cash.withdrawal_created') {
    const movement = asRecord(payload.movement, 'حركة السحب')
    const account = asRecord(payload.cashAccount, 'حساب الصندوق')
    const operation = asRecord(payload.operation, 'سجل عملية السحب')
    localId = requiredString(movement.id, 'معرّف حركة السحب')
    if (movement.storeId !== event.storeId || account.storeId !== event.storeId ||
        movement.referenceId !== account.id || movement.type !== 'withdrawal' ||
        movement.direction !== 'out') {
      throw new Error('حركة السحب لا تطابق حساب الصندوق أو المحل.')
    }
    if (operation.referenceId !== localId || operation.idempotencyKey !== event.idempotencyKey) {
      throw new Error('سجل عملية السحب لا يطابق حدث المزامنة.')
    }
    if (typeof payload.allowNegativeCash !== 'boolean') {
      throw new Error('لم يتم تحديد سياسة الرصيد السالب للسحب.')
    }
    functionName = 'apply_cash_withdrawal_sync_event'
    args = {
      p_store_id: event.storeId,
      p_local_cash_movement_id: localId,
      p_event_key: event.idempotencyKey,
      p_date_key: requiredString(movement.dateKey, 'تاريخ السحب'),
      p_amount: requiredInteger(movement.amount, 'مبلغ السحب'),
      p_description: requiredString(movement.description, 'وصف السحب'),
      p_allow_negative: payload.allowNegativeCash,
    }
  } else if (event.eventType === 'expense.created') {
    const expense = asRecord(payload.expense, 'المصروف')
    localId = requiredString(expense.id, 'معرّف المصروف')
    if (expense.storeId !== event.storeId) throw new Error('المصروف لا ينتمي إلى المحل الحالي.')
    const operation = asRecord(payload.operation, 'سجل عملية المصروف')
    if (operation.referenceId !== localId || operation.idempotencyKey !== event.idempotencyKey) {
      throw new Error('سجل عملية المصروف لا يطابق حدث المزامنة.')
    }
    const cashMovements = payload.cashMovements
    if (!Array.isArray(cashMovements) || cashMovements.length !== 1) {
      throw new Error('المصروف يجب أن يحتوي على حركة صندوق واحدة.')
    }
    const movement = asRecord(cashMovements[0], 'حركة صندوق المصروف')
    if (movement.storeId !== event.storeId || movement.referenceId !== localId ||
        movement.type !== 'expense' || movement.direction !== 'out' ||
        movement.amount !== expense.amount) {
      throw new Error('حركة الصندوق لا تطابق بيانات المصروف.')
    }
    if (payload.allowNegativeCash !== undefined && typeof payload.allowNegativeCash !== 'boolean') throw new Error('سياسة الصندوق في المصروف غير صالحة.')
    functionName = payload.allowNegativeCash === true ? 'apply_expense_sync_event_with_negative_cash' : 'apply_expense_sync_event'
    args = {
      p_store_id: event.storeId,
      p_local_expense_id: localId,
      p_local_cash_movement_id: requiredString(movement.id, 'معرّف حركة الصندوق'),
      p_event_key: event.idempotencyKey,
      p_date_key: requiredString(expense.dateKey, 'تاريخ المصروف'),
      p_amount: requiredInteger(expense.amount, 'قيمة المصروف'),
      p_category: requiredString(expense.category, 'تصنيف المصروف'),
      p_note: expense.note ?? null,
    }
  } else if (event.eventType === 'payment.created') {
    const payment = asRecord(payload.payment, 'سجل التسديد')
    const party = asRecord(payload.party, 'طرف التسديد')
    localId = requiredString(payment.id, 'معرّف التسديد')
    if (payment.storeId !== event.storeId || payment.idempotencyKey !== event.idempotencyKey) {
      throw new Error('بيانات التسديد لا تطابق حدث المزامنة.')
    }
    const partyType = requiredString(payment.partyType, 'نوع طرف التسديد')
    if (partyType !== 'customer' && partyType !== 'supplier') {
      throw new Error('نوع طرف التسديد غير مدعوم.')
    }
    const partyId = requiredString(payment.partyId, 'معرّف طرف التسديد')
    if (party.id !== partyId || party.storeId !== event.storeId) {
      throw new Error('طرف التسديد لا يطابق المحل أو الفاتورة.')
    }
    const partyMapping = await getSyncEntityMapping(event.storeId, partyType, partyId)
    if (!partyMapping) throw new Error('لم يتم ربط العميل أو المورد قبل التسديد.')
    const rawAllocations = payload.allocations
    if (!Array.isArray(rawAllocations) || rawAllocations.length === 0) {
      throw new Error('التسديد لا يحتوي على توزيعات ديون.')
    }
    const ordered = rawAllocations.map((raw) => asRecord(raw, 'توزيع الدين'))
      .sort((left, right) => requiredInteger(left.allocationOrder, 'ترتيب توزيع الدين') -
        requiredInteger(right.allocationOrder, 'ترتيب توزيع الدين'))
    const allocations: Array<Record<string, unknown>> = []
    const seenOrders = new Set<number>()
    for (const allocation of ordered) {
      if (allocation.paymentId !== localId || allocation.storeId !== event.storeId) {
        throw new Error('توزيع الدين لا ينتمي إلى سجل التسديد الحالي.')
      }
      const localDebtId = requiredString(allocation.debtId, 'معرّف الدين')
      const debtMapping = await getSyncEntityMapping(event.storeId, 'debt', localDebtId)
      if (!debtMapping) throw new Error('لم يتم ربط الدين قبل التسديد.')
      const allocationOrder = requiredInteger(allocation.allocationOrder, 'ترتيب التوزيع')
      if (seenOrders.has(allocationOrder)) throw new Error('ترتيب توزيعات الدين مكرر.')
      seenOrders.add(allocationOrder)
      allocations.push({
        allocation_id: requiredString(allocation.id, 'معرّف توزيع الدين'),
        allocation_order: allocationOrder + 1,
        debt_id: debtMapping.remoteId,
        amount: requiredInteger(allocation.amount, 'مبلغ توزيع الدين'),
      })
    }
    if (ordered.some((allocation, index) => requiredInteger(allocation.allocationOrder, 'ترتيب التوزيع') !== index)) {
      throw new Error('ترتيب توزيعات الدين غير متسلسل.')
    }
    entityType = 'payment'
    if (payload.allowNegativeCash !== undefined && typeof payload.allowNegativeCash !== 'boolean') throw new Error('سياسة الصندوق في التسديد غير صالحة.')
    if (partyType !== 'supplier' && payload.allowNegativeCash === true) throw new Error('تأكيد تجاوز الصندوق متاح لتسديد المورد فقط.')
    functionName = payload.allowNegativeCash === true ? 'apply_payment_sync_event_with_negative_cash' : 'apply_payment_sync_event'
    args = {
      p_store_id: event.storeId,
      p_local_payment_id: localId,
      p_event_key: event.idempotencyKey,
      p_date_key: requiredString(payment.dateKey, 'تاريخ التسديد'),
      p_party_type: partyType,
      p_party_id: partyMapping.remoteId,
      p_amount: requiredInteger(payment.amount, 'مبلغ التسديد'),
      p_allocations: allocations,
      p_channel: payment.channel ?? null,
      p_note: payment.note ?? null,
    }
  } else if (event.eventType === 'sale.created') {
    const sale = asRecord(payload.sale, 'فاتورة البيع')
    localId = requiredString(sale.id, 'معرّف فاتورة البيع')
    if (sale.storeId !== event.storeId || sale.idempotencyKey !== event.idempotencyKey) {
      throw new Error('بيانات فاتورة البيع لا تطابق حدث المزامنة.')
    }
    const lines = await mapSaleLines(sale.lines, event.storeId)
    const creditPaid = requiredInteger(sale.creditPaid, 'الدفع الآجل')
    const localDebt = validateDocumentDebt(payload, event.storeId, creditPaid, 'customer', sale.customerId, localId, 'البيع')
    const remoteCustomerId = sale.customerId
      ? await requireRemoteId(event.storeId, 'customer', requiredString(sale.customerId, 'معرّف العميل'), 'العميل')
      : null
    invoiceMovementPlan = planInvoiceMovements('sale', event.storeId, sale, payload)
    entityType = 'sale'
    functionName = 'apply_sale_sync_event'
    args = {
      p_store_id: event.storeId,
      p_local_sale_id: localId,
      p_local_debt_id: localDebt,
      p_date_key: requiredString(sale.dateKey, 'تاريخ البيع'),
      p_subtotal: requiredInteger(sale.subtotal, 'المجموع قبل الخصم'),
      p_discount: requiredInteger(sale.discount, 'خصم البيع'),
      p_total: requiredInteger(sale.total, 'إجمالي البيع'),
      p_cash_paid: requiredInteger(sale.cashPaid, 'المبلغ النقدي للبيع'),
      p_credit_paid: creditPaid,
      p_event_key: event.idempotencyKey,
      p_lines: lines,
      p_customer_id: remoteCustomerId,
    }
  } else if (event.eventType === 'purchase.created') {
    const purchase = asRecord(payload.purchase, 'فاتورة الشراء')
    localId = requiredString(purchase.id, 'معرّف فاتورة الشراء')
    if (purchase.storeId !== event.storeId || purchase.idempotencyKey !== event.idempotencyKey) {
      throw new Error('بيانات فاتورة الشراء لا تطابق حدث المزامنة.')
    }
    const lines = await mapPurchaseLines(purchase.lines, event.storeId)
    const creditPaid = requiredInteger(purchase.creditPaid, 'الدفع الآجل للشراء')
    const localDebt = validateDocumentDebt(payload, event.storeId, creditPaid, 'supplier', purchase.supplierId, localId, 'الشراء')
    const remoteSupplierId = purchase.supplierId
      ? await requireRemoteId(event.storeId, 'supplier', requiredString(purchase.supplierId, 'معرّف المورد'), 'المورد')
      : null
    invoiceMovementPlan = planInvoiceMovements('purchase', event.storeId, purchase, payload)
    entityType = 'purchase'
    const supplierInvoiceReference=purchase.supplierInvoiceReference==null?undefined:requiredString(purchase.supplierInvoiceReference,'رقم فاتورة المورد')
    functionName = supplierInvoiceReference ? 'apply_purchase_reference_sync_event' : 'apply_purchase_sync_event'
    args = {
      ...(supplierInvoiceReference?{p_supplier_invoice_reference:supplierInvoiceReference}:{}),
      p_store_id: event.storeId,
      p_local_purchase_id: localId,
      p_local_debt_id: localDebt,
      p_date_key: requiredString(purchase.dateKey, 'تاريخ الشراء'),
      p_total: requiredInteger(purchase.total, 'إجمالي الشراء'),
      p_cash_paid: requiredInteger(purchase.cashPaid, 'المبلغ النقدي للشراء'),
      p_credit_paid: creditPaid,
      p_event_key: event.idempotencyKey,
      p_lines: lines,
      p_supplier_id: remoteSupplierId,
    }
  } else if (event.eventType === 'productVariant.created') {
    const variant = asRecord(payload.variant, 'متغير المنتج')
    const product = asRecord(payload.product, 'المنتج المرتبط بالمتغير')
    localId = requiredString(variant.id, 'معرّف متغير المنتج')
    const productId = requiredString(variant.productId, 'معرّف المنتج')
    if (variant.storeId !== event.storeId || product.storeId !== event.storeId ||
        product.id !== productId || variant.quantity !== 0 || variant.stockValue !== 0) {
      throw new Error('متغير المنتج يجب أن يكون صفراً عند الإنشاء وأن يرتبط بمنتج من المحل نفسه.')
    }
    const parentRemoteId = await requireRemoteId(event.storeId, 'product', productId, 'المنتج الأب')
    functionName = 'apply_product_variant_sync_event'
    args = {
      p_store_id: event.storeId,
      p_local_variant_id: localId,
      p_remote_product_id: parentRemoteId,
      p_event_key: event.idempotencyKey,
      p_sku: variant.sku ?? null,
      p_barcode: variant.barcode ?? null,
      p_size: variant.size ?? null,
      p_color: variant.color ?? null,
      p_model: variant.model ?? null,
      p_attributes: variant.attributes ?? {},
      p_retail_price: requiredInteger(variant.retailPrice, 'سعر التجزئة للخيار'),
      p_wholesale_price: requiredInteger(variant.wholesalePrice, 'سعر الجملة للخيار'),
      p_reorder_level: requiredInteger(variant.reorderLevel, 'حد التنبيه للخيار'),
    }
  } else if (event.eventType === 'productVariant.updated' || event.eventType === 'productVariant.archived') {
    const variant = asRecord(payload.variant, 'متغير المنتج')
    const baseVariant = asRecord(payload.baseVariant, 'نسخة المتغير السابقة')
    localId = requiredString(variant.id, 'معرّف متغير المنتج')
    if (variant.storeId !== event.storeId || baseVariant.id !== localId || baseVariant.storeId !== event.storeId ||
        variant.productId !== baseVariant.productId || variant.quantity !== baseVariant.quantity ||
        variant.stockValue !== baseVariant.stockValue || variant.unitCost !== baseVariant.unitCost) {
      throw new Error('تحديث الخيار لا يطابق نسخته السابقة أو حاول تغيير رصيد المخزون.')
    }
    const parentRemoteId = await requireRemoteId(
      event.storeId,
      'product',
      requiredString(variant.productId, 'معرّف المنتج الأب'),
      'المنتج الأب',
    )
    const remoteVariantId = await requireRemoteId(
      event.storeId,
      'productVariant',
      localId,
      'متغير المنتج',
    )
    functionName = 'apply_product_variant_maintenance_sync_event'
    args = {
      p_store_id: event.storeId,
      p_local_variant_id: localId,
      p_remote_variant_id: remoteVariantId,
      p_remote_product_id: parentRemoteId,
      p_event_key: event.idempotencyKey,
      p_event_type: event.eventType,
      p_expected_base: baseVariant,
      p_variant: variant,
    }

  } else if (
    event.eventType === 'product.created' ||
    event.eventType === 'product.updated' ||
    event.eventType === 'product.archived' ||
    event.eventType === 'customer.created' ||
    event.eventType === 'supplier.created'
  ) {
    const field = entityType
    const entity = asRecord(payload[field], field)
    localId = requiredString(entity.id, 'معرّف السجل')
    if (entity.storeId !== event.storeId) throw new Error('المحل في حمولة الحدث لا يطابق المحل الحالي.')
    const openingMovement = payload.openingMovement
    if (openingMovement !== undefined && openingMovement !== null) {
      const movement = asRecord(openingMovement, 'حركة المخزون الافتتاحية')
      openingMovementId = requiredString(movement.id, 'معرّف حركة المخزون')
      if (movement.storeId !== event.storeId || movement.productId !== localId || movement.type !== 'opening') {
        throw new Error('حركة المخزون الافتتاحية لا تطابق المنتج أو المحل.')
      }
    }
    if (event.eventType === 'product.updated' || event.eventType === 'product.archived') {
      const baseEntity = asRecord(payload.baseProduct, 'نسخة المنتج السابقة')
      if (baseEntity.id !== localId || baseEntity.storeId !== event.storeId) {
        throw new Error('نسخة المنتج السابقة لا تطابق السجل المراد تعديله؛ أوقفنا الرفع لتجنب تعارض الأجهزة.')
      }
      functionName = 'apply_catalog_sync_event_with_conflict_guard'
      args = {
        p_store_id: event.storeId,
        p_event_type: event.eventType,
        p_local_id: localId,
        p_event_key: event.idempotencyKey,
        p_entity: entity,
        p_opening_movement: openingMovement ?? null,
        p_base_entity: baseEntity,
      }
    } else {
      functionName = 'apply_catalog_sync_event'
      args = {
        p_store_id: event.storeId,
        p_event_type: event.eventType,
        p_local_id: localId,
        p_event_key: event.idempotencyKey,
        p_entity: entity,
        p_opening_movement: openingMovement ?? null,
      }
    }
  } else if (event.eventType === 'debt.opening_created') {
    const debt = asRecord(payload.debt, 'الدين الافتتاحي')
    const party = asRecord(payload.party, 'طرف الدين')
    localId = requiredString(debt.id, 'معرّف الدين')
    const partyId = requiredString(debt.partyId, 'معرّف طرف الدين')
    if (party.id !== partyId || debt.storeId !== event.storeId || party.storeId !== event.storeId) {
      throw new Error('بيانات طرف الدين لا تطابق بيانات الحدث.')
    }
    const partyType = requiredString(debt.partyType, 'نوع طرف الدين')
    if (partyType !== 'customer' && partyType !== 'supplier') {
      throw new Error('نوع طرف الدين غير مدعوم.')
    }
    functionName = debt.note == null ? 'apply_opening_debt_sync_event' : 'apply_opening_debt_note_sync_event'
    args = {
      p_store_id: event.storeId,
      p_event_key: event.idempotencyKey,
      p_party_type: partyType,
      p_party_local_id: partyId,
      p_debt: debt,
    }
  } else if (event.eventType === 'cash.opening_created') {
    const account = asRecord(payload.account, 'حساب الصندوق')
    localId = requiredString(account.id, 'معرّف حساب الصندوق')
    if (account.storeId !== event.storeId) throw new Error('المحل في حساب الصندوق لا يطابق الحدث.')
    if (account.balance !== account.openingBalance) throw new Error('رصيد الصندوق لا يطابق الرصيد الافتتاحي.')
    functionName = 'apply_cash_opening_sync_event'
    args = {
      p_store_id: event.storeId,
      p_event_key: event.idempotencyKey,
      p_local_cash_account_id: localId,
      p_opening_balance: requiredNumber(account.openingBalance, 'الرصيد الافتتاحي'),
      p_date_key: requiredString(account.openedDateKey, 'تاريخ فتح الصندوق'),
    }
  } else if (event.eventType === 'day_close.created') {
    const close = asRecord(payload.dayClose, 'إقفال اليوم')
    localId = requiredString(close.id, 'معرّف إقفال اليوم')
    if (close.storeId !== event.storeId || close.idempotencyKey !== event.idempotencyKey) {
      throw new Error('سجل إقفال اليوم لا يطابق هوية المحل أو مفتاح العملية.')
    }
    const expectedCash = requiredSignedInteger(close.expectedCash, 'النقد المتوقع عند الإقفال')
    const actualCash = requiredNumber(close.actualCash, 'النقد الفعلي عند الإقفال')
    const difference = requiredSignedInteger(close.difference, 'فرق الإقفال')
    if (difference !== actualCash - expectedCash) {
      throw new Error('فرق إقفال اليوم لا يطابق النقد الفعلي والمتوقع.')
    }
    functionName = 'apply_day_close_sync_event'
    args = {
      p_store_id: event.storeId,
      p_local_day_close_id: localId,
      p_date_key: requiredString(close.dateKey, 'تاريخ الإقفال'),
      p_expected_cash: expectedCash,
      p_actual_cash: actualCash,
      p_difference: difference,
      p_note: typeof close.note === 'string' ? close.note : null,
      p_event_key: event.idempotencyKey,
    }
  } else {
    throw new Error('نوع حدث المزامنة غير مدعوم في هذا الإصدار.')
  }

  await verify?.()
  const { data, error } = await client.rpc(functionName, args)
  await verify?.()
  if (error) throw error
  const result = asRecord(data, 'نتيجة الخادم')
  if (result.ok !== true) throw new Error('لم يؤكد الخادم حفظ حدث المزامنة.')
  const remoteId = requiredString(result.remoteId, 'معرّف السجل السحابي')
  if (result.entityType !== entityType) throw new Error('نوع السجل الذي أعاده الخادم غير مطابق للحدث.')

  if (event.eventType === 'inventory.damage_created') {
    const damage = asRecord(payload.damage, 'سجل التلف')
    if (requiredInteger(result.cost, 'تكلفة التلف الخادمية') !== requiredInteger(damage.cost, 'تكلفة التلف المحلية')) {
      throw new Error('تكلفة التلف الخادمية لا تطابق الدفتر المحلي.')
    }
    requiredString(result.stockMovementRemoteId, 'معرّف حركة التلف الخادمية')
  }

  if (event.eventType === 'inventory.stock_count_created') {
    const count = asRecord(payload.count, 'تسوية الجرد')
    if (
      requiredSignedInteger(result.systemQuantity, 'كمية النظام الخادمية') !== requiredSignedInteger(count.systemQuantity, 'كمية النظام المحلية') ||
      requiredInteger(result.actualQuantity, 'الكمية الفعلية الخادمية') !== requiredInteger(count.actualQuantity, 'الكمية الفعلية المحلية') ||
      requiredSignedInteger(result.difference, 'فرق الجرد الخادمي') !== requiredSignedInteger(count.difference, 'فرق الجرد المحلي') ||
      requiredSignedInteger(result.costImpact, 'أثر التكلفة الخادمي') !== requiredSignedInteger(count.costImpact, 'أثر التكلفة المحلي')
    ) {
      throw new Error('نتيجة الجرد الخادمية لا تطابق الدفتر المحلي.')
    }
    requiredString(result.stockMovementRemoteId, 'معرّف حركة الجرد الخادمية')
  }

  if (event.eventType === 'sale_return.created' || event.eventType === 'purchase_return.created') {
    const returnRecord = asRecord(
      payload[event.eventType === 'sale_return.created' ? 'saleReturn' : 'purchaseReturn'],
      'المرتجع',
    )
    const localTotal = requiredInteger(returnRecord.totalAmount, 'قيمة المرتجع المحلية')
    const remoteTotal = requiredInteger(result.totalAmount, 'قيمة المرتجع الخادمية')
    if (localTotal !== remoteTotal) {
      throw new Error('قيمة المرتجع في الخادم لا تطابق الدفتر المحلي؛ تم إيقاف تأكيد الحدث للمراجعة.')
    }
  }

  const movementMappings = invoiceMovementPlan ? resolveInvoiceMovementReceipts(invoiceMovementPlan, result) : []
  for (const mapping of movementMappings) {
    await saveSyncEntityMapping({ storeId: event.storeId, ...mapping })
  }

  if (entityType === 'dayClose') {
    if (remoteId !== localId) throw new Error('معرّف إقفال اليوم السحابي لا يطابق المعرّف المحلي.')
  } else {
    await saveSyncEntityMapping({
      storeId: event.storeId,
      entityType,
      localId,
      remoteId,
    })
  }

  if (event.eventType === 'inventory.damage_created' || event.eventType === 'inventory.stock_count_created') {
    const movement = asRecord((payload.stockMovements as unknown[])[0], 'حركة المخزون')
    const movementRemoteId = requiredString(result.stockMovementRemoteId, 'معرّف حركة المخزون السحابية')
    await saveSyncEntityMapping({
      storeId: event.storeId,
      entityType: 'stockMovement',
      localId: requiredString(movement.id, 'معرّف حركة المخزون المحلية'),
      remoteId: movementRemoteId,
    })
  }

  if (event.eventType === 'cash.withdrawal_created') {
    if (result.entityType !== 'cashMovement') throw new Error('نوع حركة السحب السحابية غير مطابق.')
  }

  if (event.eventType === 'expense.created') {
    const cashMovementRemoteId = requiredString(result.cashMovementRemoteId, 'معرّف حركة المصروف السحابية')
    const movement = asRecord((payload.cashMovements as unknown[])[0], 'حركة المصروف')
    await saveSyncEntityMapping({
      storeId: event.storeId,
      entityType: 'cashMovement',
      localId: requiredString(movement.id, 'معرّف حركة المصروف المحلية'),
      remoteId: cashMovementRemoteId,
    })
  }

  if (event.eventType === 'payment.created') {
    const allocations = payload.allocations
    if (!Array.isArray(allocations)) throw new Error('توزيعات التسديد غير صالحة بعد تأكيد الخادم.')
    for (const raw of allocations) {
      const allocation = asRecord(raw, 'توزيع التسديد')
      const allocationId = requiredString(allocation.id, 'معرّف توزيع التسديد')
      await saveSyncEntityMapping({
        storeId: event.storeId,
        entityType: 'paymentAllocation',
        localId: allocationId,
        remoteId: allocationId,
      })
    }
  }

  if (event.eventType === 'sale.created' || event.eventType === 'purchase.created') {
    const document = asRecord(payload[event.eventType === 'sale.created' ? 'sale' : 'purchase'], 'الفاتورة')
    const lines = Array.isArray(document.lines) ? document.lines : []
    const lineType: SyncEntityType = event.eventType === 'sale.created' ? 'saleLine' : 'purchaseLine'
    for (const rawLine of lines) {
      const line = asRecord(rawLine, 'سطر الفاتورة')
      const lineId = requiredString(line.lineId, 'معرّف سطر الفاتورة')
      await saveSyncEntityMapping({
        storeId: event.storeId,
        entityType: lineType,
        localId: lineId,
        remoteId: lineId,
      })
    }

    const creditPaid = requiredInteger(document.creditPaid, 'قيمة الدين')
    if (creditPaid > 0) {
      const localDebt = localDebtId(payload, creditPaid, event.eventType === 'sale.created' ? 'البيع' : 'الشراء')
      const remoteDebt = requiredString(result.debtRemoteId, 'معرّف الدين السحابي')
      if (localDebt) {
        await saveSyncEntityMapping({
          storeId: event.storeId,
          entityType: 'debt',
          localId: localDebt,
          remoteId: remoteDebt,
        })
      }
    }
  }

  if (openingMovementId) {
    const remoteMovementId = requiredString(result.openingMovementId, 'معرّف حركة المخزون السحابية')
    if (remoteMovementId !== openingMovementId) {
      throw new Error('معرّف حركة المخزون الافتتاحية غير مطابق.')
    }
    await saveSyncEntityMapping({
      storeId: event.storeId,
      entityType: 'stockMovement',
      localId: openingMovementId,
      remoteId: remoteMovementId,
    })
  }
}

export async function processSyncQueue(
  storeId: string,
  limit = 20,
  verify?: WorkspaceAccessCheck,
  actorScope?: LocalActorScope,
): Promise<SyncWorkerSummary> {
  await verify?.()
  const events = await claimSyncEvents(
    storeId,
    limit,
    30_000,
    new Date(),
    SUPPORTED_SYNC_EVENTS,
    actorScope,
  )
  let synced = 0
  let failed = 0
  let blockedByDependencies = 0

  for (const event of events) {
    const leaseToken = event.leaseToken
    if (!leaseToken) {
      failed += 1
      continue
    }

    let leaseValid = true
    let renewalInFlight: Promise<void> | undefined
    const heartbeat = setInterval(() => {
      if (!leaseValid || renewalInFlight) return
      renewalInFlight = renewSyncEvent(event.id, leaseToken, OUTBOX_LEASE_MS)
        .then((renewed) => {
          if (!renewed) leaseValid = false
        })
        .catch(() => {
          leaseValid = false
        })
        .finally(() => {
          renewalInFlight = undefined
        })
    }, OUTBOX_HEARTBEAT_MS)

    try {
      const missing = await getMissingSyncDependencies(storeId, event)
      if (missing.length > 0) {
        blockedByDependencies += 1
        clearInterval(heartbeat)
        if (renewalInFlight) await renewalInFlight
        if (!leaseValid) {
          failed += 1
          continue
        }
        const reason = `تنتظر المزامنة ربط السجلات السابقة: ${missing.map((item) => item.entityType + ':' + item.localId).join(', ')}`
        const deferred = await deferSyncEvent(event.id, leaseToken, reason)
        if (!deferred) failed += 1
        continue
      }

      // A batch is leased up front. Later events may have expired while an
      // earlier RPC was in flight; never start a remote write on a stale lease.
      if (!leaseValid || !await renewSyncEvent(event.id, leaseToken, OUTBOX_LEASE_MS)) {
        leaseValid = false
        throw new Error('انتهت مهلة حجز الحدث قبل إرساله؛ ستتم إعادة المحاولة بأمان.')
      }
      if (actorScope) assertQueuedActor(event, actorScope)
      await applyEvent(event, verify, actorScope)
      clearInterval(heartbeat)
      if (renewalInFlight) await renewalInFlight
      if (!leaseValid) throw new Error('فقدت عملية المزامنة حجزها؛ لن يؤكد هذا العامل النتيجة.')
      const acknowledged = await acknowledgeSyncEvent(event.id, leaseToken)
      if (!acknowledged) throw new Error('انتهت مهلة حجز الحدث قبل تأكيده؛ ستتم إعادة المحاولة بأمان.')
      synced += 1
    } catch (error) {
      clearInterval(heartbeat)
      if (renewalInFlight) await renewalInFlight
      // A stale worker must never release a lease that another worker reclaimed.
      if (error instanceof WorkspaceAccessChangedError) {
        if (leaseValid) await deferSyncEvent(event.id, leaseToken, error.message)
        // Unprocessed leases expire naturally; do not dispatch any more events.
        throw error
      }
      if (leaseValid) await releaseSyncEvent(event.id, leaseToken, error)
      failed += 1
    }
  }

  const queue = await getSyncQueueSummary(storeId)
  return {
    claimed: events.length,
    synced,
    failed,
    blockedByDependencies,
    remaining: queue.total,
  }
}


export interface StoreSyncSummary {
  push: SyncWorkerSummary
  pulledTransactions: number
  pulledChanges: number
  revision: number | null
  bootstrapped: boolean
  blockedReason?: 'legacy_relink_required'
}

/**
 * Pushes this device's durable outbox first, then pulls committed remote
 * transactions. A device without a cursor may bootstrap only when its local
 * store has no unsynced business rows; hydration enforces that condition.
 */
export async function processStoreSync(storeId: string, verify?: WorkspaceAccessCheck, actorScope?: LocalActorScope): Promise<StoreSyncSummary> {
  await verify?.()
  const localStore = await db.stores.get(storeId)
  if (!localStore) {
    throw new Error('سجل المحل غير موجود على هذا الجهاز؛ أوقفنا المزامنة ولم نرسل أو نستقبل أي بيانات.')
  }
  let initialCursor = await db.syncCursors.get(storeId)
  let bootstrapped = false

  if (localStore.syncStatus === 'pending_link') {
    // Only the original durable setup operation authorizes the first cloud link.
    // Without it, preserve the old fail-closed behavior and leave the Outbox untouched.
    const setupOperation = await db.operations
      .where('storeId').equals('setup')
      .filter((operation) => operation.operation === 'opening' && operation.referenceId === storeId)
      .first()

    if (!setupOperation) {
      const remaining = await db.syncOutbox.where('storeId').equals(storeId).count()
      return {
        push: { claimed: 0, synced: 0, failed: 0, blockedByDependencies: 0, remaining },
        pulledTransactions: 0,
        pulledChanges: 0,
        revision: null,
        bootstrapped: false,
        blockedReason: 'legacy_relink_required',
      }
    }

    const expectedSnapshotRequestKey = `link-bootstrap:${setupOperation.idempotencyKey}`
    const savedCheckpoint = localStore.syncBootstrap
    if (savedCheckpoint &&
        (savedCheckpoint.setupIdempotencyKey !== setupOperation.idempotencyKey ||
         savedCheckpoint.snapshotRequestKey !== expectedSnapshotRequestKey ||
         !Number.isFinite(Date.parse(savedCheckpoint.requestStartedAt)))) {
      throw new Error('بيانات نقطة بدء الربط لا تطابق عملية الإعداد الأصلية؛ أوقفنا المزامنة لحماية البيانات.')
    }

    if (savedCheckpoint?.snapshotId && Number.isSafeInteger(savedCheckpoint.baseRevision)) {
      const baseRevision = savedCheckpoint.baseRevision as number
      if (!initialCursor) {
        await db.syncCursors.put({ storeId, revision: baseRevision, updatedAt: new Date().toISOString() })
        initialCursor = await db.syncCursors.get(storeId)
      } else if (initialCursor.revision < baseRevision) {
        throw new Error('مؤشر المزامنة أقدم من نقطة بدء الربط المحفوظة؛ أوقفنا التقدم بالمؤشر.')
      }
    } else {
      if (initialCursor) {
        throw new Error('يوجد مؤشر مزامنة بلا نقطة ربط موثقة؛ أوقفنا الربط التلقائي ويتطلب الأمر مراجعة.')
      }
      const requestStartedAt = savedCheckpoint?.requestStartedAt ?? new Date().toISOString()
      const ageMs = Date.now() - Date.parse(requestStartedAt)
      // Keep a conservative client recovery window even though the server now
      // retains an idempotency tombstone and rejects expired-key replay safely.
      if (!Number.isFinite(ageMs) || ageMs < 0 || ageMs >= 20 * 60 * 60 * 1000) {
        throw new Error('انتهت نافذة استعادة طلب اللقطة بأمان؛ احتفظنا بالمحل والعمليات المحلية ويتطلب الربط مراجعة قبل إعادة المحاولة.')
      }
      if (!savedCheckpoint) {
        await db.stores.put({
          ...localStore,
          syncBootstrap: {
            setupIdempotencyKey: setupOperation.idempotencyKey,
            snapshotRequestKey: expectedSnapshotRequestKey,
            requestStartedAt,
          },
        })
      }
      await verify?.()
      const checkpoint = await linkPendingCloudStore(
        localStore,
        setupOperation.idempotencyKey,
        expectedSnapshotRequestKey,
        actorScope?.userId,
      )
      await verify?.()
      const createdAt = new Date().toISOString()
      await db.transaction('rw', [db.stores, db.syncCursors], async () => {
        const currentStore = await db.stores.get(storeId)
        if (!currentStore || currentStore.syncStatus !== 'pending_link' ||
            currentStore.syncBootstrap?.setupIdempotencyKey !== setupOperation.idempotencyKey ||
            currentStore.syncBootstrap?.snapshotRequestKey !== expectedSnapshotRequestKey) {
          throw new Error('تغيرت حالة المحل أو هوية طلب اللقطة أثناء الربط؛ أوقفنا المزامنة.')
        }
        if (currentStore.syncBootstrap.snapshotId &&
            (currentStore.syncBootstrap.snapshotId !== checkpoint.snapshotId ||
             currentStore.syncBootstrap.baseRevision !== checkpoint.baseRevision)) {
          throw new Error('تعارضت نقطة الربط المحفوظة مع استجابة الخادم؛ أوقفنا المزامنة.')
        }
        await db.stores.put({
          ...currentStore,
          syncBootstrap: {
            ...currentStore.syncBootstrap,
            snapshotId: checkpoint.snapshotId,
            baseRevision: checkpoint.baseRevision,
            createdAt,
          },
        })
        const existingCursor = await db.syncCursors.get(storeId)
        if (!existingCursor) {
          await db.syncCursors.add({ storeId, revision: checkpoint.baseRevision, updatedAt: createdAt })
        } else if (existingCursor.revision < checkpoint.baseRevision) {
          throw new Error('مؤشر مزامنة متزامن أقدم من اللقطة؛ أوقفنا حفظ نقطة الربط.')
        }
      })
      initialCursor = await db.syncCursors.get(storeId)
    }
    if (!initialCursor) throw new Error('تعذر حفظ مؤشر بداية الربط؛ بقيت البيانات المحلية دون تغيير.')
    bootstrapped = true
  }
  if (!initialCursor) {
    const [pendingOutbox, ...localCounts] = await Promise.all([
      db.syncOutbox.where('storeId').equals(storeId).count(),
      db.products.where('storeId').equals(storeId).count(),
      db.productVariants.where('storeId').equals(storeId).count(),
      db.customers.where('storeId').equals(storeId).count(),
      db.suppliers.where('storeId').equals(storeId).count(),
      db.sales.where('storeId').equals(storeId).count(),
      db.purchases.where('storeId').equals(storeId).count(),
      db.debts.where('storeId').equals(storeId).count(),
      db.payments.where('storeId').equals(storeId).count(),
      db.paymentAllocations.where('storeId').equals(storeId).count(),
      db.cashAccounts.where('storeId').equals(storeId).count(),
      db.cashMovements.where('storeId').equals(storeId).count(),
      db.expenses.where('storeId').equals(storeId).count(),
      db.saleReturns.where('storeId').equals(storeId).count(),
      db.purchaseReturns.where('storeId').equals(storeId).count(),
      db.damages.where('storeId').equals(storeId).count(),
      db.stockMovements.where('storeId').equals(storeId).count(),
      db.stockCounts.where('storeId').equals(storeId).count(),
      db.dayCloses.where('storeId').equals(storeId).count(),
      db.suspendedCarts.where('storeId').equals(storeId).count(),
      db.syncEntityMappings.where('storeId').equals(storeId).count(),
      db.operations.where('storeId').equals(storeId).count(),
      db.audits.where('storeId').equals(storeId).count(),
      db.employees.where('storeId').equals(storeId).count(),
      db.employeePayTerms.where('storeId').equals(storeId).count(),
      db.employeeWorkEntries.where('storeId').equals(storeId).count(),
      db.employeeLedgerEntries.where('storeId').equals(storeId).count(),
      db.operationIntents.where('storeId').equals(storeId).count(),
    ])
    if (pendingOutbox > 0 || localCounts.some((count) => count > 0)) {
      throw new Error('هذا الجهاز يحتوي على عمليات أو بيانات محلية بلا مؤشر مزامنة؛ أوقفنا الرفع والسحب حتى نجهز دمجاً آمناً للبيانات القديمة.')
    }
    if (localStore.syncStatus !== 'linked') {
      throw new Error('لا يوجد ارتباط سحابي مؤكد لهذا المحل؛ أوقفنا المزامنة حتى يتم التحقق من ربطه بالحساب.')
    }
  }

  const push = await processSyncQueue(storeId, 20, verify, actorScope)
  await verify?.()
  if (push.remaining > 0) {
    const remainingEvents = await db.syncOutbox.where('storeId').equals(storeId).toArray()
    const activeEvents = remainingEvents.filter((event) => event.status !== 'conflict')
    if (activeEvents.length > 0) {
      throw new Error(`لم تكتمل مزامنة ${activeEvents.length} عملية محلية؛ احتفظنا بها ولم ننزّل تغييرات الأجهزة الأخرى حتى تُحل مشكلة الإرسال.`)
    }
    // Terminal conflicts are retained for explicit review. Their referenced
    // local rows are pinned by applyStoreChangeTransaction, so unrelated feed
    // revisions can proceed without overwriting the rejected local operation.
  }

  const client = actorScope ? await getActorBoundSupabaseClient(actorScope.userId) : getSupabaseClient()
  const guardedClient = verify ? { rpc: async (name: string, args: Record<string, unknown>) => {
    await verify()
    const response = await client.rpc(name, args)
    await verify()
    return response
  } } : client
  let cursor = await db.syncCursors.get(storeId)
  if (!cursor) {
    const localStore = await db.stores.get(storeId)
    if (!localStore) throw new Error('المحل غير موجود محلياً؛ لا يمكن بدء المزامنة.')
    const snapshot = await downloadStoreSnapshot(
      guardedClient,
      storeId,
      createStoreRestoreRequestKey(),
    )
    await verify?.()
    await hydrateEmptyStoreFromSnapshot(snapshot, { allowExistingEmptyStore: true })
    cursor = await db.syncCursors.get(storeId)
    if (!cursor) throw new Error('لم يتم حفظ مؤشر الاستعادة الأولية؛ أوقفنا السحب لحماية البيانات.')
    bootstrapped = true
  }

  let pulledTransactions = 0
  let pulledChanges = 0
  const downloaded = await downloadStoreChanges(guardedClient, storeId, cursor.revision, undefined, async (page) => {
    for (const transaction of page) {
      await verify?.()
      const result = await applyStoreChangeTransaction(storeId, transaction)
      if (result === 'applied') {
        pulledTransactions += 1
        pulledChanges += transaction.changes.length
      }
    }
  }, actorScope?.role)

  if (downloaded.hasMore) {
    // A complete bounded prefix has already committed. The next periodic sync
    // resumes from the durable cursor, including during initial cloud linking.
    throw new Error('تم حفظ دفعة من التغييرات؛ توجد دفعات أخرى ستُستكمل تلقائياً.')
  }

  if (localStore.syncStatus === 'pending_link') {
    const remainingOutbox = await db.syncOutbox.where('storeId').equals(storeId).count()
    if (remainingOutbox !== 0) {
      throw new Error('لم يكتمل رفع العمليات الافتتاحية؛ أبقينا المحل محلياً حتى تكتمل إعادة المحاولة.')
    }
    const currentStore = await db.stores.get(storeId)
    if (!currentStore || currentStore.syncStatus !== 'pending_link' || !currentStore.syncBootstrap) {
      throw new Error('تعذر إثبات اكتمال نقطة الربط؛ لم نفعّل المزامنة العادية.')
    }
    // Persist the successful link before attempting snapshot cleanup.
    await db.stores.put({ ...currentStore, syncStatus: 'linked' })

    const completedSnapshotId = currentStore.syncBootstrap.snapshotId
    if (completedSnapshotId) {
      try {
        const { error: finishError } = await client.rpc('finish_store_snapshot', {
          p_snapshot_id: completedSnapshotId,
        })
        if (finishError) {
          // Cleanup is best-effort: a durable linked state must never be rolled back
          // because an expired/finished snapshot could not be released.
          console.warn('تعذر تنظيف لقطة الربط المكتملة؛ سيبقى الربط ناجحاً.', finishError)
        }
      } catch (finishError) {
        console.warn('تعذر تنظيف لقطة الربط المكتملة؛ سيبقى الربط ناجحاً.', finishError)
      }
    }
  }

  return {
    push,
    pulledTransactions,
    pulledChanges,
    revision: (await db.syncCursors.get(storeId))?.revision ?? null,
    bootstrapped,
  }
}


export type ProductConflictResolution = 'keep_remote' | 'keep_local'

function isResolvableProductConflict(event: SyncOutboxRecord): boolean {
  // Only an explicit optimistic-base rejection authorizes rebasing/discarding
  // an edit. Permanent errors and uncertain outcomes must remain for review.
  return event.status === 'conflict' &&
    (event.eventType === 'product.updated' || event.eventType === 'product.archived') &&
    (event.failureCategory === 'business_conflict' || event.failureCategory === undefined) &&
    event.lastError?.includes('catalog_conflict_product_changed_on_another_device') === true
}

export async function getProductSyncConflict(storeId: string): Promise<SyncOutboxRecord | undefined> {
  const events = await db.syncOutbox.where('storeId').equals(storeId).toArray()
  return events.find(isResolvableProductConflict)
}

/**
 * Explicitly resolves a catalog conflict. "keep_remote" discards only the
 * conflicting local edit so the next pull can apply the server row. "keep_local"
 * refreshes the base catalog snapshot and retries the user's chosen edit.
 */
export async function resolveProductSyncConflict(
  storeId: string,
  eventId: string,
  resolution: ProductConflictResolution,
  verify?: WorkspaceAccessCheck,
  actorScope?: LocalActorScope,
): Promise<void> {
  await verify?.()
  const event = await db.syncOutbox.get(eventId)
  if (!event || event.storeId !== storeId || !isResolvableProductConflict(event)) {
    throw new Error('لم يعد تعارض المنتج المحدد موجوداً؛ حدّث حالة المزامنة وحاول مجدداً.')
  }

  if (actorScope) assertQueuedActor(event, actorScope)
  const product = asRecord(event.payload.product, 'المنتج المحلي المتعارض')
  const localId = requiredString(product.id, 'معرّف المنتج المحلي')
  if (product.storeId !== storeId) throw new Error('المنتج المتعارض لا ينتمي للمحل الحالي.')
  const mapping = await getSyncEntityMapping(storeId, 'product', localId)
  if (!mapping) {
    throw new Error('تعذر ربط المنتج المحلي بنسخته السحابية؛ لم نعد محاولة الرفع.')
  }

  // Reuse the existing manager/owner-only read RPC. Direct wildcard SELECT
  // is intentionally denied for protected cost columns.
  const client = actorScope ? await getActorBoundSupabaseClient(actorScope.userId) : getSupabaseClient()
  await verify?.()
  const { data, error } = await client.rpc('read_product_sync_base', {
    p_store_id: storeId,
    p_product_id: mapping.remoteId,
  })
  await verify?.()
  if (error) throw new Error('تعذر قراءة نسخة المنتج السحابية: ' + (error.message || 'لم يسمح الخادم بالقراءة'))
  if (!data || data.id !== mapping.remoteId || data.store_id !== storeId) throw new Error('لم نعثر على النسخة الحالية المطابقة للمنتج في الخادم.')

  const baseProduct = normalizeProductOptionals(Object.fromEntries(
    Object.entries(data as Record<string, unknown>).map(([key, value]) => [
      key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase()),
      value,
    ]),
  ))
  baseProduct.id = localId
  baseProduct.storeId = storeId

  if (resolution === 'keep_remote') {
    await db.transaction('rw', [db.products, db.syncOutbox], async () => {
      const current = await db.syncOutbox.get(eventId)
      if (!current || current.storeId !== storeId || !isResolvableProductConflict(current) ||
          current.idempotencyKey !== event.idempotencyKey || JSON.stringify(current.payload) !== JSON.stringify(event.payload)) {
        throw new Error('تغيرت حالة التعارض قبل تأكيد اختيارك.')
      }
      const related = await db.syncOutbox.where('storeId').equals(storeId).toArray()
      if (related.some(candidate => candidate.id !== eventId &&
          (productIds(candidate).has(localId) || candidate.causalPredecessorKeys?.includes(event.idempotencyKey)))) {
        throw new Error('توجد عمليات محلية مرتبطة بهذا المنتج؛ لن نستبدل مخزونه أو نحذف التعارض قبل مراجعتها.')
      }
      const localProduct = await db.products.get(localId)
      if (!localProduct || localProduct.storeId !== storeId) {
        throw new Error('المنتج المحلي غير موجود؛ لم نحذف تعارض المزامنة.')
      }
      await db.products.put({
        ...localProduct,
        ...baseProduct,
        id: localId,
        storeId,
      } as typeof localProduct)
      await db.syncOutbox.delete(eventId)
    })
    return
  }

  await db.transaction('rw', db.syncOutbox, async () => {
    const current = await db.syncOutbox.get(eventId)
    if (!current || current.storeId !== storeId || !isResolvableProductConflict(current) ||
        current.idempotencyKey !== event.idempotencyKey || JSON.stringify(current.payload) !== JSON.stringify(event.payload)) {
      throw new Error('تغيرت حالة التعارض قبل إعادة المحاولة.')
    }
    const now = new Date().toISOString()
    await db.syncOutbox.put({
      ...current,
      payload: { ...current.payload, baseProduct },
      status: 'pending',
      failureCategory: undefined,
      attempts: 0,
      nextAttemptAt: now,
      leaseExpiresAt: undefined,
      leaseToken: undefined,
      lastError: undefined,
      updatedAt: now,
    })
  })
}
