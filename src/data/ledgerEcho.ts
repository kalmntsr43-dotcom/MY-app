import { db } from './db'
import type { OperationLog } from '../domain/types'

const reversals = new Set(['sale_return', 'purchase_return', 'sale_cancel', 'purchase_cancel'])
const cashOnly = new Set(['opening', 'customer_payment', 'supplier_payment'])

function mismatch(): never {
  throw new Error('تعذر مطابقة حركة الخادم مع العملية المحفوظة على الجهاز. توقف التحديث لحماية الدفتر.')
}

/**
 * These RPCs acknowledge the parent (account, payment, return or cancelled
 * invoice), not the child movement. Reuse a local ID only with evidence from
 * this device's operation log. A second device has no such log and imports
 * the server ID. Called inside the same transaction as the mapping and cursor.
 */
export async function localLedgerEcho(
  storeId: string,
  table: 'cashMovement' | 'stockMovement',
  row: Record<string, unknown>,
): Promise<string | undefined> {
  const { type, referenceId, dateKey, idempotencyKey } = row
  const stock = table === 'stockMovement'
  if (typeof type !== 'string' || !(reversals.has(type) || (!stock && cashOnly.has(type)))) return
  if (typeof referenceId !== 'string' || !referenceId) mismatch()
  const operations = await db.operations.where('referenceId').equals(referenceId)
    .filter(op => op.storeId === storeId && op.operation === type).toArray()
  let setup: OperationLog | undefined
  if (type === 'opening') {
    const setups = await db.operations.where('referenceId').equals(storeId)
      .filter(op => op.storeId === 'setup' && op.operation === 'opening').toArray()
    if (setups.length > 1) mismatch()
    setup = setups[0]
  }
  if (operations.length + Number(Boolean(setup)) > 1) mismatch()
  const op = setup ?? operations[0]
  if (!op) {
    // Missing reference mappings must not turn our own acknowledgement into
    // an independent movement. Only the final colon separates a stock line.
    if (typeof idempotencyKey === 'string') {
      const suffix = idempotencyKey.lastIndexOf(':')
      const candidate = stock && suffix > 0 ? idempotencyKey.slice(0, suffix) : idempotencyKey
      const claimed = await db.operations.where('[storeId+idempotencyKey]').equals([storeId, candidate]).first()
      if (claimed) mismatch()
    }
    return
  }
  if (type === 'opening') {
    const account = await db.cashAccounts.get(referenceId)
    if (!account || account.storeId !== storeId ||
        account.openingBalance !== row.amount || account.openedDateKey !== dateKey) mismatch()
  }
  const key = setup ? `setup:${op.idempotencyKey}:cash-opening` : op.idempotencyKey
  if (dateKey !== op.dateKey || typeof idempotencyKey !== 'string' || !key) mismatch()

  if (!stock) {
    if (idempotencyKey !== key || !Number.isSafeInteger(row.amount)) mismatch()
    const matches = await db.cashMovements.where('referenceId').equals(referenceId)
      .filter(m => m.storeId === storeId && m.type === type).toArray()
    // The wizard skips the local zero entry. openCash and PostgreSQL record it.
    if (setup && matches.length === 0 && row.amount === 0 && row.direction === 'in') return
    const [local] = matches
    if (matches.length !== 1 || local.dateKey !== dateKey ||
        local.direction !== row.direction || local.amount !== row.amount) mismatch()
    return local.id
  }

  // The server appends the invoice line UUID to the original operation key.
  if (!idempotencyKey.startsWith(key + ':')) mismatch()
  const lineId = idempotencyKey.slice(key.length + 1)
  if (!lineId) mismatch()
  const lines = await db.stockMovements.where('referenceId').equals(referenceId)
    .filter(m => m.storeId === storeId && m.type === type &&
      m.productId === row.productId && (m.variantId ?? null) === (row.variantId ?? null)).toArray()
  const matches = lines.filter(m => m.sourceLineId === lineId)
  // Older clients recorded the parent and SKU but no sourceLineId.
  const local = matches.length === 1 ? matches[0] : lines.length === 1 && !lines[0].sourceLineId ? lines[0] : undefined
  if (!local || local.dateKey !== dateKey || local.quantityChange !== row.quantityChange ||
      local.costImpact !== row.costImpact || (local.carryingValueImpact != null && row.carryingValueImpact != null &&
      local.carryingValueImpact !== row.carryingValueImpact)) mismatch()
  return local.id
}
