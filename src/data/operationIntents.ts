import { db, type OperationIntentRecord } from './db'

export interface OperationIntentInput<TPayload> {
  storeId: string
  operationType: string
  payload: TPayload
}

interface OperationIntentOptions {
  requireOriginalPending?: boolean
  /** Optional stable key reserved for a verified supplier invoice. */
  purchaseInvoiceKey?: string
  pendingScope?: (intent: OperationIntentRecord) => boolean
}

function stableSerialize(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return `[${value.map(stableSerialize).join(',')}]`
  const record = value as Record<string, unknown>
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stableSerialize(record[key])}`).join(',')}}`
}

async function getOrCreateIntent<TPayload>(
  input: OperationIntentInput<TPayload>,
  options: OperationIntentOptions,
): Promise<OperationIntentRecord> {
  const fingerprint = stableSerialize(input.payload)
  if (options.purchaseInvoiceKey && (input.operationType !== 'purchase' || !/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(options.purchaseInvoiceKey))) throw new Error('مرجع فاتورة الشراء غير صالح')
  return db.transaction('rw', db.operationIntents, async () => {
    const existing = await db.operationIntents
      .where('[storeId+operationType+fingerprint]')
      .equals([input.storeId, input.operationType, fingerprint])
      .first()
    if (options.purchaseInvoiceKey) {
      const prior = await db.operationIntents.where('storeId').equals(input.storeId).filter(i=>i.idempotencyKey===options.purchaseInvoiceKey).first()
      if (prior && prior.id!==existing?.id) throw new Error('توجد مسودة مختلفة مرتبطة بفاتورة المورد نفسها')
      if (existing && existing.idempotencyKey!==options.purchaseInvoiceKey) throw new Error('مرجع الفاتورة لا يطابق المسودة الأصلية')
    }
    if (options.requireOriginalPending) {
      const pending = await db.operationIntents.where('storeId').equals(input.storeId)
        .filter(intent => intent.operationType === input.operationType && intent.executionState !== 'completed' && (!options.pendingScope || options.pendingScope(intent))).toArray()
      if (pending.length && !pending.some(intent => intent.id === existing?.id)) {
        throw new Error('توجد مسودة غير مؤكدة. استعد بياناتها الأصلية أو تجاهلها بعد التحقق قبل تسجيل عملية مختلفة.')
      }
    }
    const now = new Date().toISOString()
    if (existing) {
      if (existing.executionState === 'completed') {
        throw new Error('العملية السابقة حُفظت محلياً وما زالت تنتظر إقرار استلام النتيجة؛ أكدها أولاً قبل بدء عملية مطابقة جديدة.')
      }
      await db.operationIntents.update(existing.id, { executionState: 'executing', updatedAt: now })
      return { ...existing, executionState: 'executing' as const, updatedAt: now }
    }
    const intent: OperationIntentRecord = {
      id: crypto.randomUUID(),
      storeId: input.storeId,
      operationType: input.operationType,
      fingerprint,
      idempotencyKey: options.purchaseInvoiceKey ?? crypto.randomUUID(),
      payload: input.payload,
      executionState: 'executing',
      createdAt: now,
      updatedAt: now,
    }
    await db.operationIntents.add(intent)
    return intent
  })
}

/**
 * Persists the exact command snapshot before domain execution. A rejected or
 * interrupted attempt leaves the same key available for an identical retry.
 * A confirmed local result remains until the UI explicitly acknowledges it.
 * Changed payloads are distinct unless the caller requires resolving the original pending intent first.
 */
export async function executeWithOperationIntent<TPayload, TResult>(
  input: OperationIntentInput<TPayload>,
  execute: (idempotencyKey: string) => Promise<TResult>,
  options: OperationIntentOptions = {},
): Promise<TResult> {
  const intent = await getOrCreateIntent(input, options)
  let result: TResult
  try {
    result = await execute(intent.idempotencyKey)
  } catch (error) {
    // A crashed attempt remains "executing"; only a caught rejection with a
    // durable local outcome check may later be eligible for explicit discard.
    await db.operationIntents.update(intent.id, {
      executionState: 'needs_review',
      updatedAt: new Date().toISOString(),
    })
    throw error
  }
  await db.operationIntents.update(intent.id, { executionState: 'completed', updatedAt: new Date().toISOString() })
  return result
}

export async function listPendingOperationIntents(
  storeId: string,
  operationType?: string,
): Promise<OperationIntentRecord[]> {
  const intents = await db.operationIntents.where('storeId').equals(storeId).toArray()
  return intents
    .filter((intent) => !operationType || intent.operationType === operationType)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

export async function findPendingOperationIntent(
  input: OperationIntentInput<unknown>,
): Promise<OperationIntentRecord | undefined> {
  const fingerprint = stableSerialize(input.payload)
  return db.operationIntents
    .where('[storeId+operationType+fingerprint]')
    .equals([input.storeId, input.operationType, fingerprint])
    .first()
}

/**
 * Retire a completed intent only after its local operation marker proves the
 * business transaction committed. Outbox delivery is independent and may
 * still be pending or already acknowledged.
 */
export async function acknowledgeCompletedOperationIntent(id: string): Promise<void> {
  await db.transaction('rw', [db.operationIntents, db.operations, db.debts], async () => {
    const intent = await db.operationIntents.get(id)
    if (!intent) return
    if (intent.executionState !== 'completed') {
      throw new Error('لا يمكن تأكيد هذه النية؛ لم تُسجل نتيجة محلية مكتملة بعد.')
    }
    const operation = await db.operations
      .where('[storeId+idempotencyKey]')
      .equals([intent.storeId, intent.idempotencyKey])
      .first()
    const expectedOperations: Record<string, string[]> = {
      sale: ['sale'],
      purchase: ['purchase'],
      payment: ['customer_payment', 'supplier_payment'],
      'opening-debt': ['opening'],
      expense: ['expense'],
      withdrawal: ['withdrawal'],
      'sale-return': ['sale_return'],
      'purchase-return': ['purchase_return'],
      'sale-cancel': ['sale_cancel'],
      'purchase-cancel': ['purchase_cancel'],
      'stock-count': ['stock_count'],
      'inventory-damage': ['damage'],
    }
    if (!operation || !expectedOperations[intent.operationType]?.includes(operation.operation)) {
      throw new Error('لا يوجد سجل عملية محلي مطابق يؤكد اكتمال هذه النية؛ احتفظ بها وأعد المحاولة بالمفتاح الأصلي.')
    }
    if (intent.operationType === 'opening-debt') {
      const command = intent.payload as { partyType?: unknown; partyId?: unknown; amount?: unknown; dateKey?: unknown; note?: unknown }
      const debt = await db.debts.get(operation.referenceId)
      if (!debt || debt.storeId !== intent.storeId || debt.referenceId !== intent.storeId || debt.partyType !== command.partyType || debt.partyId !== command.partyId || debt.originalAmount !== command.amount || debt.dateKey !== command.dateKey || (debt.note ?? '') !== (command.note ?? '')) {
        throw new Error('لا يوجد دين افتتاحي مطابق يؤكد نتيجة العملية المحفوظة.')
      }
    }
    await db.operationIntents.delete(id)
  })
}

/**
 * A local intent can be discarded only after a caught failed attempt and both
 * durable evidence stores prove that the local business transaction did not
 * commit. Domain operations write their operation log and Outbox event
 * atomically, so either marker blocks deletion. Legacy/unknown and crashed
 * "executing" intents must be retried with their original key instead.
 */
export async function discardPendingOperationIntent(id: string): Promise<void> {
  await db.transaction('rw', db.operationIntents, db.operations, db.syncOutbox, async () => {
    const intent = await db.operationIntents.get(id)
    if (!intent) return
    if (intent.executionState !== 'needs_review') {
      throw new Error('لا يمكن حذف هذه النية بأمان؛ حالتها غير مؤكدة. أعد المحاولة بالمفتاح الأصلي أولاً.')
    }
    const outboxEvent = await db.syncOutbox
      .where('[storeId+idempotencyKey]')
      .equals([intent.storeId, intent.idempotencyKey])
      .first()
    if (outboxEvent) {
      throw new Error('لا يمكن حذف النية؛ يوجد حدث مزامنة محفوظ بالمفتاح نفسه. اترك المزامنة تعيد المحاولة.')
    }
    const operation = await db.operations
      .where('[storeId+idempotencyKey]')
      .equals([intent.storeId, intent.idempotencyKey])
      .first()
    if (operation) {
      throw new Error('لا يمكن حذف النية؛ يوجد سجل عملية محلي بهذا المفتاح. أعد المحاولة بالمفتاح الأصلي لاستعادة نتيجتها.')
    }
    await db.operationIntents.delete(id)
  })
}
