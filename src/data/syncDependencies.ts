import { db, type SyncEntityType, type SyncOutboxRecord } from './db'
import { getSyncEntityMapping } from './syncEntityMap'

export interface SyncDependency {
  entityType: SyncEntityType | 'operation'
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
    if (item.variantId !== undefined && item.variantId !== null) {
      addUnique(target, 'productVariant', item.variantId, 'متغير المنتج')
    }
  }
}

type DependencyEvent = Pick<SyncOutboxRecord, 'eventType' | 'payload'> & Partial<Pick<SyncOutboxRecord, 'causalPredecessorKeys' | 'createdAt'>>

export function getSyncEventDependencies(event: DependencyEvent): SyncDependency[] {
  const payload = asRecord(event.payload)
  // Earlier versions emitted variant updates/archives without schemaVersion.
  // Accept that exact legacy shape without mutating the durable payload.
  const legacyVariantMaintenance = payload?.schemaVersion === undefined &&
    (event.eventType === 'productVariant.updated' || event.eventType === 'productVariant.archived') &&
    Boolean(asRecord(payload?.variant) && asRecord(payload?.baseVariant))
  if (!payload || (payload.schemaVersion !== 1 && !legacyVariantMaintenance)) throw new Error('إصدار حمولة المزامنة غير مدعوم.')
  const dependencies: SyncDependency[] = []

  switch (event.eventType) {
    case 'productVariant.created': {
      const variant = asRecord(payload.variant)
      addUnique(dependencies, 'product', variant?.productId, 'المنتج الأب')
      break
    }
    case 'productVariant.updated':
    case 'productVariant.archived': {
      const variant = asRecord(payload.variant)
      const baseVariant = asRecord(payload.baseVariant)
      addUnique(dependencies, 'product', variant?.productId, 'المنتج الأب')
      addUnique(dependencies, 'productVariant', baseVariant?.id ?? variant?.id, 'متغير المنتج')
      if (payload.reactivationSourceEventKey !== undefined) {
        dependencies.push({ entityType: 'operation', localId: 'source:' + requiredId(payload.reactivationSourceEventKey, 'العملية الأصلية') })
        const entity = asRecord(payload.variant)
        if (event.causalPredecessorKeys === undefined) dependencies.push({ entityType: 'operation', localId: 'productVariant.archived:' + requiredId(entity?.id, 'متغير المنتج') })
      }
      break
    }
    case 'product.updated':
    case 'product.archived': {
      const product = asRecord(payload.product)
      addUnique(dependencies, 'product', product?.id, 'المنتج')
      if (payload.reactivationSourceEventKey !== undefined) {
        dependencies.push({ entityType: 'operation', localId: 'source:' + requiredId(payload.reactivationSourceEventKey, 'العملية الأصلية') })
        const entity = asRecord(payload.product)
        if (event.causalPredecessorKeys === undefined) dependencies.push({ entityType: 'operation', localId: 'product.archived:' + requiredId(entity?.id, 'المنتج') })
      }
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
      if (damage?.variantId !== undefined && damage?.variantId !== null) {
        addUnique(dependencies, 'productVariant', damage.variantId, 'متغير المنتج')
      }
      break
    }
    case 'inventory.stock_count_created': {
      const count = asRecord(payload.count)
      addUnique(dependencies, 'product', count?.productId, 'المنتج')
      if (count?.variantId !== undefined && count?.variantId !== null) {
        addUnique(dependencies, 'productVariant', count.variantId, 'متغير المنتج')
      }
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

  for (const key of event.causalPredecessorKeys ?? []) {
    const localId = 'source:' + requiredId(key, 'العملية السابقة')
    if (!dependencies.some(item => item.entityType === 'operation' && item.localId === localId)) {
      dependencies.push({ entityType: 'operation', localId })
    }
  }
  return dependencies
}

export async function getMissingSyncDependencies(
  storeId: string,
  event: DependencyEvent,
): Promise<SyncDependency[]> {
  const dependencies = getSyncEventDependencies(event)
  const missing: SyncDependency[] = []
  for (const dependency of dependencies) {
    if (dependency.entityType === 'operation') {
      if (dependency.localId.startsWith('source:')) {
        const sourceEvent = await db.syncOutbox.where('[storeId+idempotencyKey]').equals([storeId, dependency.localId.slice(7)]).first()
        if (sourceEvent) missing.push(dependency)
      } else {
        const [archiveEventType, entityId] = dependency.localId.split(':', 2)
        const pendingArchive = await db.syncOutbox.where('storeId').equals(storeId).filter((candidate) => {
          if (candidate.eventType !== archiveEventType ||
              (event.createdAt !== undefined && candidate.createdAt > event.createdAt)) return false
          const candidatePayload = asRecord(candidate.payload)
          const entity = asRecord(candidatePayload?.[archiveEventType === 'product.archived' ? 'product' : 'variant'])
          return entity?.id === entityId
        }).first()
        if (pendingArchive) missing.push(dependency)
      }
      continue
    }
    if (!await getSyncEntityMapping(storeId, dependency.entityType, dependency.localId)) {
      missing.push(dependency)
    }
  }
  return missing
}
