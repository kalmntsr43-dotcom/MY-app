import type { SyncEntityType, SyncOutboxRecord } from './db'
import { getSyncEntityMapping } from './syncEntityMap'

export interface SyncDependency {
  entityType: SyncEntityType
  localId: string
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function requiredId(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`حمولة حدث المزامنة تفتقد معرّف ${label}.`)
  return value
}

function addUnique(target: SyncDependency[], entityType: SyncEntityType, localId: unknown, label: string) {
  const id = requiredId(localId, label)
  if (!target.some((item) => item.entityType === entityType && item.localId === id)) {
    target.push({ entityType, localId: id })
  }
}

function cashAccountDependency(target: SyncDependency[], payload: Record<string, unknown>) {
  const movements = Array.isArray(payload.cashMovements)
    ? payload.cashMovements
    : payload.movement
      ? [payload.movement]
      : []
  if (movements.length === 0) return
  const account = asRecord(payload.cashAccount)
  addUnique(target, 'cashAccount', account?.id, 'حساب الصندوق')
}

function lineProductDependencies(target: SyncDependency[], lines: unknown) {
  if (!Array.isArray(lines)) throw new Error('حمولة حدث المزامنة تفتقد قائمة الأصناف.')
  for (const line of lines) {
    const item = asRecord(line)
    if (!item) throw new Error('أحد أسطر حدث المزامنة غير صالح.')
    addUnique(target, 'product', item.productId, 'المنتج')
    if (item.variantId) addUnique(target, 'productVariant', item.variantId, 'متغير المنتج')
    lotAllocationDependencies(target, item.lotAllocations)
  }
}

function lotAllocationDependencies(target: SyncDependency[], value: unknown) {
  if (value === undefined || value === null) return
  if (!Array.isArray(value)) throw new Error('تخصيص دفعات حركة المخزون غير صالح.')
  for (const raw of value) {
    const allocation = asRecord(raw)
    if (!allocation) throw new Error('أحد تخصيصات دفعات حركة المخزون غير صالح.')
    addUnique(target, 'purchase', allocation.purchaseId, 'فاتورة الشراء للدفعة')
    addUnique(target, 'purchaseLine', allocation.purchaseLineId, 'سطر الشراء للدفعة')
  }
}

export function getSyncEventDependencies(event: Pick<SyncOutboxRecord, 'eventType' | 'payload'>): SyncDependency[] {
  const payload = asRecord(event.payload)
  if (!payload || payload.schemaVersion !== 1) throw new Error('إصدار حمولة المزامنة غير مدعوم.')
  const dependencies: SyncDependency[] = []

  switch (event.eventType) {
    case 'product.updated':
    case 'product.archived': {
      const product = asRecord(payload.product)
      addUnique(dependencies, 'product', product?.id, 'المنتج')
      break
    }
    case 'sale.created': {
      const sale = asRecord(payload.sale)
      if (!sale) throw new Error('حمولة البيع غير صالحة.')
      lineProductDependencies(dependencies, sale.lines)
      if (sale.customerId) addUnique(dependencies, 'customer', sale.customerId, 'العميل')
      cashAccountDependency(dependencies, payload)
      break
    }
    case 'purchase.created': {
      const purchase = asRecord(payload.purchase)
      if (!purchase) throw new Error('حمولة الشراء غير صالحة.')
      lineProductDependencies(dependencies, purchase.lines)
      if (purchase.supplierId) addUnique(dependencies, 'supplier', purchase.supplierId, 'المورد')
      cashAccountDependency(dependencies, payload)
      break
    }
    case 'payment.created': {
      const payment = asRecord(payload.payment)
      if (!payment) throw new Error('حمولة التسديد غير صالحة.')
      if (payment.partyType !== 'customer' && payment.partyType !== 'supplier') {
        throw new Error('نوع طرف التسديد غير صالح.')
      }
      addUnique(dependencies, payment.partyType, payment.partyId, 'الطرف')
      if (!Array.isArray(payload.allocations)) throw new Error('حمولة التسديد تفتقد توزيع الديون.')
      for (const allocation of payload.allocations) {
        const item = asRecord(allocation)
        if (!item) throw new Error('أحد توزيعات التسديد غير صالح.')
        addUnique(dependencies, 'debt', item.debtId, 'الدين')
      }
      cashAccountDependency(dependencies, payload)
      break
    }
    case 'sale_return.created': {
      const saleReturn = asRecord(payload.saleReturn)
      const sale = asRecord(payload.sale)
      if (!saleReturn || !sale) throw new Error('حمولة مرتجع البيع غير صالحة.')
      addUnique(dependencies, 'sale', sale.id, 'فاتورة البيع')
      lineProductDependencies(dependencies, saleReturn.lines)
      for (const rawLine of saleReturn.lines as unknown[]) {
        const line = asRecord(rawLine)
        addUnique(dependencies, 'saleLine', line?.saleLineId, 'سطر فاتورة البيع الأصلي')
      }
      if (saleReturn.refundMode === 'credit') {
        if (!Array.isArray(payload.debts)) throw new Error('حمولة مرتجع البيع الآجل تفتقد الدين المرتبط.')
        for (const debt of payload.debts) {
          const item = asRecord(debt)
          addUnique(dependencies, 'debt', item?.id, 'دين العميل')
        }
      }
      cashAccountDependency(dependencies, payload)
      break
    }
    case 'purchase_return.created': {
      const purchaseReturn = asRecord(payload.purchaseReturn)
      const purchase = asRecord(payload.purchase)
      if (!purchaseReturn || !purchase) throw new Error('حمولة مرتجع الشراء غير صالحة.')
      addUnique(dependencies, 'purchase', purchase.id, 'فاتورة الشراء')
      lineProductDependencies(dependencies, purchaseReturn.lines)
      for (const rawLine of purchaseReturn.lines as unknown[]) {
        const line = asRecord(rawLine)
        addUnique(dependencies, 'purchaseLine', line?.purchaseLineId, 'سطر فاتورة الشراء الأصلي')
      }
      if (!Array.isArray(payload.debts)) throw new Error('حمولة مرتجع الشراء تفتقد ديون المورد.')
      if (payload.debts.length > 0) {
        for (const debt of payload.debts) {
          const item = asRecord(debt)
          addUnique(dependencies, 'debt', item?.id, 'دين المورد')
        }
      }
      cashAccountDependency(dependencies, payload)
      break
    }
    case 'inventory.damage_created': {
      const damage = asRecord(payload.damage)
      addUnique(dependencies, 'product', damage?.productId, 'المنتج')
      if (damage?.variantId) addUnique(dependencies, 'productVariant', damage.variantId, 'متغير المنتج')
      lotAllocationDependencies(dependencies, damage?.lotAllocations)
      break
    }
    case 'inventory.stock_count_created': {
      const count = asRecord(payload.count)
      addUnique(dependencies, 'product', count?.productId, 'المنتج')
      if (count?.variantId) addUnique(dependencies, 'productVariant', count.variantId, 'متغير المنتج')
      lotAllocationDependencies(dependencies, count?.lotAllocations)
      break
    }
    case 'sale.cancelled': {
      const sale = asRecord(payload.sale)
      addUnique(dependencies, 'sale', sale?.id, 'فاتورة البيع')
      cashAccountDependency(dependencies, payload)
      break
    }
    case 'purchase.cancelled': {
      const purchase = asRecord(payload.purchase)
      addUnique(dependencies, 'purchase', purchase?.id, 'فاتورة الشراء')
      cashAccountDependency(dependencies, payload)
      break
    }
    case 'expense.created':
    case 'cash.withdrawal_created': {
      cashAccountDependency(dependencies, payload)
      break
    }
    case 'suspended_cart.upserted': {
      const cart = asRecord(payload.cart)
      if (!cart) throw new Error('حمولة السلة المعلقة غير صالحة.')
      if (!Array.isArray(cart.lines)) throw new Error('السلة المعلقة لا تحتوي على أصناف.')
      for (const raw of cart.lines) {
        const line = asRecord(raw)
        if (!line) throw new Error('أحد أصناف السلة المعلقة غير صالح.')
        addUnique(dependencies, 'product', line.productId, 'منتج السلة المعلقة')
        if (line.variantId) addUnique(dependencies, 'productVariant', line.variantId, 'متغير السلة المعلقة')
      }
      if (cart.customerId) addUnique(dependencies, 'customer', cart.customerId, 'عميل السلة المعلقة')
      break
    }
    case 'suspended_cart.deleted':
      break
    case 'debt.opening_created': {
      const debt = asRecord(payload.debt)
      const party = asRecord(payload.party)
      const partyType = debt?.partyType
      if (partyType !== 'customer' && partyType !== 'supplier') throw new Error('نوع طرف الدين الافتتاحي غير صالح.')
      addUnique(dependencies, partyType, party?.id, 'طرف الدين')
      break
    }
    default:
      break
  }

  return dependencies
}

export async function getMissingSyncDependencies(
  storeId: string,
  event: Pick<SyncOutboxRecord, 'eventType' | 'payload'>,
): Promise<SyncDependency[]> {
  const dependencies = getSyncEventDependencies(event)
  const missing: SyncDependency[] = []
  for (const dependency of dependencies) {
    if (!await getSyncEntityMapping(storeId, dependency.entityType, dependency.localId)) {
      missing.push(dependency)
    }
  }
  return missing
}
