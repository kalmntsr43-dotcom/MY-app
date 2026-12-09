import { db, type SyncEntityMapping, type SyncEntityType } from './db'
import type { StoreChange, StoreChangeTransaction, StoreChangeEntityType } from './storeChanges'

type Row = Record<string, unknown>
type TableName =
  | 'stores' | 'products' | 'productVariants' | 'customers' | 'suppliers' | 'sales' | 'purchases'
  | 'debts' | 'payments' | 'paymentAllocations' | 'cashAccounts' | 'cashMovements'
  | 'expenses' | 'saleReturns' | 'purchaseReturns' | 'damages' | 'stockMovements'
  | 'stockCounts' | 'dayCloses' | 'suspendedCarts'

const TABLES = [
  db.stores, db.products, db.productVariants, db.customers, db.suppliers, db.sales, db.purchases,
  db.debts, db.payments, db.paymentAllocations, db.cashAccounts, db.cashMovements,
  db.expenses, db.saleReturns, db.purchaseReturns, db.damages, db.stockMovements,
  db.stockCounts, db.dayCloses, db.suspendedCarts, db.syncEntityMappings,
  db.syncCursors, db.syncOutbox,
]

const ENTITY_TO_TABLE: Partial<Record<StoreChangeEntityType, TableName>> = {
  store: 'stores',
  product: 'products',
  productVariant: 'productVariants',
  customer: 'customers',
  supplier: 'suppliers',
  cashAccount: 'cashAccounts',
  cashMovement: 'cashMovements',
  expense: 'expenses',
  sale: 'sales',
  purchase: 'purchases',
  debt: 'debts',
  payment: 'payments',
  paymentAllocation: 'paymentAllocations',
  stockMovement: 'stockMovements',
  stockCount: 'stockCounts',
  damage: 'damages',
  saleReturn: 'saleReturns',
  purchaseReturn: 'purchaseReturns',
  dayClose: 'dayCloses',
  suspendedCart: 'suspendedCarts',
}

const MAPPABLE_TYPES = new Set<StoreChangeEntityType>([
  'product','productVariant','customer','supplier','sale','purchase','debt','payment',
  'paymentAllocation','cashAccount','cashMovement','expense','saleReturn',
  'purchaseReturn','saleLine','purchaseLine','saleReturnLine','purchaseReturnLine',
  'damage','stockCount','stockMovement',
])

const TABLE_BY_TYPE: Partial<Record<StoreChangeEntityType, TableName>> = ENTITY_TO_TABLE

function row(value: unknown, label: string): Row {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`بيانات ${label} في التغيير السحابي غير صالحة.`)
  }
  return value as Row
}

function camelKey(key: string): string {
  return key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase())
}

function camelize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(camelize)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [camelKey(key), camelize(item)]))
}

function requiredText(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`التغيير السحابي يفتقد ${label}.`)
  return value
}

function mapKey(type: StoreChangeEntityType, remoteId: string): string {
  return `${type}:${remoteId}`
}

function tableFor(type: StoreChangeEntityType) {
  const name = TABLE_BY_TYPE[type]
  if (!name) throw new Error(`تطبيق نوع التغيير ${type} غير مدعوم بعد؛ لم نحرك مؤشر المزامنة.`)
  return db[name]
}

function localReference(
  mappings: Map<string, string>,
  type: StoreChangeEntityType,
  remoteId: unknown,
): string | undefined {
  if (typeof remoteId !== 'string' || !remoteId) return undefined
  return mappings.get(mapKey(type, remoteId)) ?? remoteId
}

function makeMapping(
  storeId: string,
  type: StoreChangeEntityType,
  remoteId: string,
  localId: string,
  at: string,
): SyncEntityMapping | undefined {
  if (!MAPPABLE_TYPES.has(type)) return undefined
  return {
    id: crypto.randomUUID(),
    storeId,
    entityType: type as SyncEntityType,
    localId,
    remoteId,
    createdAt: at,
    updatedAt: at,
  }
}

function normalizeRecord(
  change: StoreChange,
  storeId: string,
  localId: string,
  mappings: Map<string, string>,
): Row {
  const raw = row(camelize(change.rowData), change.entityType)
  const createdAt = typeof raw.createdAt === 'string' ? raw.createdAt : change.rowData.created_at as string
  if (typeof createdAt !== 'string' || !createdAt) {
    throw new Error(`السجل ${change.entityType} لا يحتوي تاريخ إنشاء صالحاً.`)
  }
  const result: Row = {
    ...raw,
    id: localId,
    storeId,
    createdAt,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : createdAt,
  }

  if (change.entityType === 'store') {
    result.role = typeof raw.role === 'string' ? raw.role : 'owner'
    return result
  }
  if (change.entityType === 'cashMovement' || change.entityType === 'stockMovement') {
    result.type = raw.movementType ?? raw.type
  }
  if (change.entityType === 'debt' || change.entityType === 'payment') {
    const partyType = raw.partyType
    const remoteParty = partyType === 'customer' ? raw.customerId : raw.supplierId
    const mapped = localReference(mappings, partyType === 'customer' ? 'customer' : 'supplier', remoteParty)
    if (!mapped) throw new Error('تعذر ربط طرف الدين أو الدفعة بالجهاز الحالي.')
    result.partyId = mapped
    if (change.entityType === 'debt') {
      result.referenceId = localReference(
        mappings,
        partyType === 'customer' ? 'sale' : 'purchase',
        raw.referenceId,
      )
    }
  }
  if (change.entityType === 'sale') {
    result.customerId = localReference(mappings, 'customer', raw.customerId)
  }
  if (change.entityType === 'purchase') {
    result.supplierId = localReference(mappings, 'supplier', raw.supplierId)
  }
  if (change.entityType === 'paymentAllocation') {
    result.paymentId = localReference(mappings, 'payment', raw.paymentId)
    result.debtId = localReference(mappings, 'debt', raw.debtId)
  }
  if (change.entityType === 'cashMovement') {
    result.referenceId = mapReferenceForMovement(raw, mappings)
  }
  if (change.entityType === 'stockMovement') {
    result.productId = localReference(mappings, 'product', raw.productId)
    result.variantId = raw.variantId ? localReference(mappings, 'productVariant', raw.variantId) : undefined
    result.referenceId = mapStockReference(raw, mappings)
  }
  if (change.entityType === 'productVariant') {
    result.productId = localReference(mappings, 'product', raw.productId)
    if (!result.productId) throw new Error('متغير المنتج وصل قبل تعريف المنتج الأساسي.')
  }
  if (change.entityType === 'damage' || change.entityType === 'stockCount') {
    const productId = localReference(mappings, 'product', raw.productId)
    if (!productId) throw new Error('وصلت حركة تلف أو جرد قبل ربط المنتج.')
    result.productId = productId
    result.variantId = raw.variantId ? localReference(mappings, 'productVariant', raw.variantId) : undefined
    if (raw.variantId && !result.variantId) throw new Error('وصلت حركة مخزون قبل ربط متغير المنتج.')
    if (raw.lotAllocations !== undefined && !Array.isArray(raw.lotAllocations)) {
      throw new Error('تخصيصات دفعات حركة المخزون غير صالحة.')
    }
    const allocations = (raw.lotAllocations as unknown[] | undefined ?? []).map((item) => {
      const allocation = row(item, 'تخصيص دفعة التلف أو الجرد')
      const purchaseId = localReference(mappings, 'purchase', allocation.purchaseId)
      const purchaseLineId = localReference(mappings, 'purchaseLine', allocation.purchaseLineId)
      const quantity = Number(allocation.quantity)
      if (!purchaseId || !purchaseLineId || !Number.isSafeInteger(quantity) || quantity <= 0) {
        throw new Error('مرجع أو كمية دفعة التلف أو الجرد غير صالح.')
      }
      return { purchaseId, purchaseLineId, quantity }
    })
    if (new Set(allocations.map((item) => item.purchaseLineId)).size !== allocations.length) {
      throw new Error('تخصيص حركة المخزون يحتوي على دفعة مكررة.')
    }
    const allocated = allocations.reduce((sum, item) => sum + item.quantity, 0)
    const maximum = change.entityType === 'damage'
      ? Number(raw.quantity)
      : Math.max(0, -Number(raw.difference))
    if (!Number.isSafeInteger(maximum) || allocated > maximum) {
      throw new Error('إجمالي تخصيص الدفعات يتجاوز كمية التلف أو نقص الجرد.')
    }
    if (change.entityType === 'stockCount' && Number(raw.difference) >= 0 && allocated !== 0) {
      throw new Error('زيادة الجرد لا يمكن ربطها بدفعات مستهلكة.')
    }
    result.lotAllocations = raw.lotAllocations === undefined ? undefined : allocations
  }
  if (change.entityType === 'saleReturn') {
    result.saleId = localReference(mappings, 'sale', raw.saleId)
  }
  if (change.entityType === 'purchaseReturn') {
    result.purchaseId = localReference(mappings, 'purchase', raw.purchaseId)
  }
  if (change.entityType === 'suspendedCart') {
    result.customerId = localReference(mappings, 'customer', raw.customerId)
  }
  if (change.entityType === 'suspendedCart' && Array.isArray(raw.lines)) {
    result.lines = raw.lines.map((line) => {
      const item = row(line, 'سطر السلة')
      return {
        ...item,
        productId: localReference(mappings, 'product', item.productId),
        ...(item.variantId ? { variantId: localReference(mappings, 'productVariant', item.variantId) } : {}),
      }
    })
  }
  return result
}

function mapReferenceForMovement(raw: Row, mappings: Map<string, string>): string {
  const type = raw.movementType ?? raw.type
  const ref = raw.referenceId
  const candidates: StoreChangeEntityType[] =
    type === 'sale' || type === 'sale_cancel' ? ['sale'] :
    type === 'purchase' || type === 'purchase_cancel' ? ['purchase'] :
    type === 'customer_payment' || type === 'supplier_payment' ? ['payment'] :
    type === 'expense' ? ['expense'] :
    type === 'sale_return' ? ['saleReturn'] :
    type === 'purchase_return' ? ['purchaseReturn'] :
    type === 'damage' ? ['damage'] :
    type === 'stock_count' ? ['stockCount'] :
    ['cashAccount']
  for (const candidate of candidates) {
    const mapped = localReference(mappings, candidate, ref)
    if (mapped) return mapped
  }
  return requiredText(ref, 'مرجع حركة الصندوق')
}

function mapStockReference(raw: Row, mappings: Map<string, string>): string {
  const type = raw.movementType ?? raw.type
  const ref = raw.referenceId
  const candidate: StoreChangeEntityType =
    type === 'sale' || type === 'sale_cancel' ? 'sale' :
    type === 'purchase' || type === 'purchase_cancel' ? 'purchase' :
    type === 'sale_return' ? 'saleReturn' :
    type === 'purchase_return' ? 'purchaseReturn' :
    type === 'damage' ? 'damage' :
    type === 'count' ? 'stockCount' : 'product'
  return localReference(mappings, candidate, ref) ?? requiredText(ref, 'مرجع حركة المخزون')
}

function normalizeLine(
  change: StoreChange,
  mappings: Map<string, string>,
  localId: string,
): Row {
  const raw = row(camelize(change.rowData), 'سطر الفاتورة')
  return {
    ...raw,
    id: localId,
    lineId: localId,
    productId: localReference(mappings, 'product', raw.productId),
    variantId: raw.variantId ? localReference(mappings, 'productVariant', raw.variantId) : undefined,
    lotAllocations: (change.entityType === 'saleLine' || change.entityType === 'saleReturnLine') && Array.isArray(raw.lotAllocations)
      ? raw.lotAllocations.map((item) => {
        const allocation = row(item, 'توزيع دفعة البيع')
        return {
          purchaseId: localReference(mappings, 'purchase', allocation.purchaseId),
          purchaseLineId: localReference(mappings, 'purchaseLine', allocation.purchaseLineId),
          quantity: Number(allocation.quantity),
        }
      })
      : undefined,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : change.rowData.created_at,
  }
}

async function chooseLocalId(
  storeId: string,
  type: StoreChangeEntityType,
  remoteId: string,
  table: TableName | undefined,
): Promise<string> {
  if (!MAPPABLE_TYPES.has(type)) return remoteId
  const candidates = await db.syncEntityMappings
    .where('[storeId+entityType+remoteId]')
    .equals([storeId, type as SyncEntityType, remoteId])
    .toArray()
  if (table) {
    const target = db[table] as unknown as { get(id: string): Promise<unknown> }
    for (const candidate of candidates) {
      if (await target.get(candidate.localId)) return candidate.localId
    }
  }
  return candidates[0]?.localId ?? remoteId
}

/**
 * Applies one complete server transaction to Dexie. The local cursor and all
 * affected rows commit together. Pending local writes block pull to avoid
 * overwriting work that has not reached the server yet.
 */
export async function applyStoreChangeTransaction(
  storeId: string,
  transaction: StoreChangeTransaction,
): Promise<'applied' | 'already_applied'> {
  if (!storeId.trim() || !Number.isSafeInteger(transaction.revision) || transaction.revision < 1) {
    throw new Error('معاملة التغييرات أو المحل غير صالحين.')
  }

  return db.transaction('rw', TABLES, async () => {
    const cursor = await db.syncCursors.get(storeId)
    if (!cursor) {
      throw new Error('هذا الجهاز لا يملك نقطة استعادة آمنة؛ يجب إكمال تهيئة المزامنة أولاً.')
    }
    if (transaction.revision <= cursor.revision) return 'already_applied'
    if (transaction.revision !== cursor.revision + 1) {
      throw new Error('هناك فجوة في تسلسل المزامنة؛ لم نطبق التغييرات.')
    }

    const pending = await db.syncOutbox.where('storeId').equals(storeId).count()
    if (pending > 0) {
      throw new Error('توجد عمليات محلية لم تصل إلى الخادم؛ ارفعها قبل تنزيل تغييرات الأجهزة الأخرى.')
    }

    const mappings = new Map<string, string>()
    const currentMappings = await db.syncEntityMappings.where('storeId').equals(storeId).toArray()
    for (const item of currentMappings) mappings.set(mapKey(item.entityType, item.remoteId), item.localId)

    const mappingRows: SyncEntityMapping[] = []
    const pendingMappingKeys = new Set<string>()
    const linePatches = new Map<string, Map<string, Row | null>>()
    const returnLinePatches = new Map<string, Map<string, Row | null>>()

    // Resolve every identity before applying rows so foreign keys are independent
    // of trigger order inside the remote transaction.
    const resolvedIds = new Map<string, string>()
    for (const change of transaction.changes) {
      if (change.operation === 'delete' && change.entityType !== 'suspendedCart') {
        throw new Error('وصل حذف لسجل مالي أو مرجعي؛ أوقفنا المزامنة لحماية البيانات.')
      }
      const type = change.entityType
      const remoteId = requiredText(change.entityId, 'معرّف السجل')
      const localId = await chooseLocalId(storeId, type, remoteId, ENTITY_TO_TABLE[type])
      resolvedIds.set(mapKey(type, remoteId), localId)
      if (MAPPABLE_TYPES.has(type)) {
        const existing = await db.syncEntityMappings
          .where('[storeId+entityType+localId]')
          .equals([storeId, type as SyncEntityType, localId])
          .first()
        if (existing && existing.remoteId !== remoteId) {
          throw new Error('تعارض في ربط معرّفات السجل؛ لم نكتب أي تغيير.')
        }
        if (!existing) {
          const pendingKey = `${type}:${localId}`
          if (!pendingMappingKeys.has(pendingKey)) {
            const raw = row(camelize(change.rowData), type)
            const at = typeof raw.createdAt === 'string' ? raw.createdAt : String(change.rowData.created_at ?? transaction.committedAt)
            const mapping = makeMapping(storeId, type, remoteId, localId, at)
            if (mapping) {
              mappingRows.push(mapping)
              pendingMappingKeys.add(pendingKey)
            }
          }
          mappings.set(mapKey(type, remoteId), localId)
        } else {
          mappings.set(mapKey(type, remoteId), localId)
        }
      }
    }

    for (const change of transaction.changes) {
      const type = change.entityType
      const remoteId = requiredText(change.entityId, 'معرّف السجل')
      const localId = resolvedIds.get(mapKey(type, remoteId))
      if (!localId) throw new Error('تعذر حل المعرّف المحلي للتغيير السحابي.')
      if (change.operation === 'delete') {
        if (type !== 'suspendedCart') {
          throw new Error('نوع الحذف غير مدعوم؛ لم نحرك مؤشر المزامنة.')
        }
        await db.suspendedCarts.delete(localId)
        continue
      }
      const raw = row(camelize(change.rowData), type)

      if (type === 'saleLine' || type === 'purchaseLine' ||
          type === 'saleReturnLine' || type === 'purchaseReturnLine') {
        const line = normalizeLine(change, mappings, localId)
        const parentType: StoreChangeEntityType =
          type === 'saleLine' ? 'sale' :
          type === 'purchaseLine' ? 'purchase' :
          type === 'saleReturnLine' ? 'saleReturn' : 'purchaseReturn'
        const remoteParentId = type === 'saleLine' || type === 'saleReturnLine'
          ? raw.saleId ?? raw.saleReturnId
          : raw.purchaseId ?? raw.purchaseReturnId
        const parentId = localReference(mappings, parentType, remoteParentId)
        if (!parentId) throw new Error('سطر الفاتورة وصل قبل تعريف الفاتورة المرتبطة به.')
        const patches = type === 'saleLine' || type === 'purchaseLine' ? linePatches : returnLinePatches
        const key = `${parentType}:${parentId}`
        const group = patches.get(key) ?? new Map<string, Row | null>()
        const patchId = type === 'saleReturnLine'
          ? localReference(mappings, 'saleLine', line.saleLineId)
          : type === 'purchaseReturnLine'
            ? localReference(mappings, 'purchaseLine', line.purchaseLineId)
            : localId
        if (!patchId) throw new Error('سطر المرتجع لا يشير إلى سطر فاتورة معروف.')
        group.set(patchId, line)
        patches.set(key, group)
        continue
      }

      const normalized = normalizeRecord(change, storeId, localId, mappings)
      const table = tableFor(type) as unknown as { get(id: string): Promise<Row | undefined>; put(value: Row): Promise<unknown> }
      if (type === 'store') {
        // Store role is user-specific, not a shared store attribute. Change-feed
        // rows must never promote a member to owner or overwrite their local role.
        const existingStore = await table.get(localId)
        if (!existingStore || typeof existingStore.role !== 'string') {
          throw new Error('تعذر الحفاظ على صلاحية العضو الحالية أثناء تحديث بيانات المحل.')
        }
        normalized.role = existingStore.role
      }
      if (type === 'sale' || type === 'purchase') {
        const previous = await table.get(localId)
        normalized.lines = previous && Array.isArray(previous.lines) ? previous.lines : []
      }
      await table.put(normalized)
    }

    for (const [key, patches] of linePatches) {
      const split = key.indexOf(':')
      const parentType = key.slice(0, split) as 'sale' | 'purchase'
      const parentId = key.slice(split + 1)
      const parentTable = (parentType === 'sale' ? db.sales : db.purchases) as unknown as {
        get(id: string): Promise<Row | undefined>
        put(value: Row): Promise<unknown>
      }
      const parent = await parentTable.get(parentId)
      if (!parent) throw new Error('تعذر تطبيق سطر فاتورة دون وجود الفاتورة.')
      const existingLines = Array.isArray(parent.lines) ? parent.lines as Row[] : []
      const byId = new Map<string, Row>(existingLines.map((item) => [String(item.lineId ?? ''), item]))
      for (const [lineId, patch] of patches) {
        if (patch) {
          const line = patch as Row
          const common = {
            lineId,
            productId: String(line.productId),
            quantity: Number(line.quantity),
            enteredQuantity: Number(line.enteredQuantity),
            enteredUnit: String(line.enteredUnit) as never,
            conversionFactorSnapshot: line.conversionFactorSnapshot == null ? undefined : Number(line.conversionFactorSnapshot),
            lineTotal: Number(line.lineTotal),
            variantId: line.variantId ? String(line.variantId) : undefined,
            variantLabelSnapshot: typeof line.variantLabelSnapshot === 'string' ? line.variantLabelSnapshot : undefined,
          }
          byId.set(lineId, parentType === 'sale'
            ? {
                ...common,
                unitPrice: Number(line.unitPrice),
                cost: Number(line.cost ?? 0),
                costKnown: line.costKnown === true,
                categorySnapshot: typeof line.categorySnapshot === 'string' ? line.categorySnapshot : undefined,
                lotAllocations: Array.isArray(line.lotAllocations) ? line.lotAllocations : undefined,
              }
            : {
                ...common,
                unitCost: Number(line.unitCost),
                expiryDate: typeof line.expiryDate === 'string' ? line.expiryDate : undefined,
              })
        } else byId.delete(lineId)
      }
      await parentTable.put({ ...parent, lines: [...byId.values()] })
    }

    for (const [key, patches] of returnLinePatches) {
      const split = key.indexOf(':')
      const parentType = key.slice(0, split) as 'saleReturn' | 'purchaseReturn'
      const parentId = key.slice(split + 1)
      const parentTable = (parentType === 'saleReturn' ? db.saleReturns : db.purchaseReturns) as unknown as {
        get(id: string): Promise<Row | undefined>
        put(value: Row): Promise<unknown>
      }
      const parent = await parentTable.get(parentId)
      if (!parent) throw new Error('تعذر تطبيق سطر مرتجع دون وجود سجل المرتجع.')
      const byId = new Map<string, Row>()
      const existingReturnLines = Array.isArray(parent.lines) ? parent.lines as Row[] : []
      for (const line of existingReturnLines) {
        const reference = parentType === 'saleReturn' ? line.saleLineId : line.purchaseLineId
        byId.set(String(reference ?? ''), line)
      }
      for (const [lineId, patch] of patches) {
        if (!patch) byId.delete(lineId)
        else {
          const line = patch as Row
          byId.set(lineId, parentType === 'saleReturn'
            ? {
                saleLineId: localReference(mappings, 'saleLine', line.saleLineId),
                productId: line.productId,
                variantId: line.variantId ? localReference(mappings, 'productVariant', line.variantId) : undefined,
                variantLabelSnapshot: typeof line.variantLabelSnapshot === 'string' ? line.variantLabelSnapshot : undefined,
                quantity: Number(line.quantity),
                amount: Number(line.amount),
                cost: Number(line.cost ?? 0),
                lotAllocations: Array.isArray(line.lotAllocations) ? line.lotAllocations.map((item) => {
                  const allocation = row(item, 'توزيع دفعة المرتجع')
                  return {
                    purchaseId: localReference(mappings, 'purchase', allocation.purchaseId),
                    purchaseLineId: localReference(mappings, 'purchaseLine', allocation.purchaseLineId),
                    quantity: Number(allocation.quantity),
                  }
                }) : undefined,
              }
            : {
                purchaseLineId: localReference(mappings, 'purchaseLine', line.purchaseLineId),
                productId: line.productId,
                variantId: line.variantId ? localReference(mappings, 'productVariant', line.variantId) : undefined,
                variantLabelSnapshot: typeof line.variantLabelSnapshot === 'string' ? line.variantLabelSnapshot : undefined,
                quantity: Number(line.quantity),
                amount: Number(line.amount),
              })
        }
      }
      await parentTable.put({ ...parent, lines: [...byId.values()] } as never)
    }

    if (mappingRows.length) await db.syncEntityMappings.bulkAdd(mappingRows)
    await db.syncCursors.put({
      storeId,
      revision: transaction.revision,
      updatedAt: transaction.committedAt,
    })
    return 'applied'
  })
}
