import type { SyncOutboxRecord } from './db'

type Event = Pick<SyncOutboxRecord, 'eventType' | 'payload'>
function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}
export function productIds(event: Event): Set<string> {
  const ids = new Set<string>()
  const add = (value: unknown) => { if (typeof value === 'string' && value.trim()) ids.add(value) }
  const payload = event.payload
  switch (event.eventType) {
    case 'product.created': case 'product.updated': case 'product.archived':
      add(record(payload.product)?.id); break
    case 'productVariant.created': case 'productVariant.updated': case 'productVariant.archived':
      add(record(payload.variant)?.productId); break
    case 'sale.created': case 'sale.cancelled':
    case 'purchase.created': case 'purchase.cancelled':
    case 'sale_return.created': case 'purchase_return.created': {
      const name = event.eventType.startsWith('sale_return') ? 'saleReturn'
        : event.eventType.startsWith('purchase_return') ? 'purchaseReturn'
          : event.eventType.startsWith('sale.') ? 'sale' : 'purchase'
      const lines = record(payload[name])?.lines
      if (Array.isArray(lines)) for (const line of lines) add(record(line)?.productId)
      break
    }
    case 'inventory.damage_created': add(record(payload.damage)?.productId); break
    case 'inventory.stock_count_created': add(record(payload.count)?.productId); break
  }
  return ids
}
function isCatalogMutation(event: Event): boolean {
  return event.eventType.startsWith('product.') || event.eventType.startsWith('productVariant.')
}
function isLifecycleBarrier(event: Event): boolean {
  return event.eventType === 'product.archived' || event.eventType === 'productVariant.archived' ||
    ((event.eventType === 'product.updated' || event.eventType === 'productVariant.updated') &&
      typeof event.payload.reactivationSourceEventKey === 'string')
}

const financialEvents = new Set<Event['eventType']>([
  'cash.opening_created', 'cash.withdrawal_created', 'expense.created',
  'sale.created', 'purchase.created', 'payment.created', 'sale_return.created',
  'purchase_return.created', 'sale.cancelled', 'purchase.cancelled',
  'debt.opening_created', 'day_close.created',
])

function changesCash(event: Event): boolean {
  if (event.eventType === 'cash.opening_created' || event.eventType === 'cash.withdrawal_created') return true
  if (!financialEvents.has(event.eventType)) return false
  return Array.isArray(event.payload.cashMovements) && event.payload.cashMovements.length > 0
}

function financialBarrier(event: Event, prior: Event): boolean {
  if (!financialEvents.has(event.eventType) || !financialEvents.has(prior.eventType)) return false
  // A store has one cash ledger. Cash postings must not overtake each other
  // after a failed upload; day closing must not overtake a prior posting.
  return event.eventType === 'day_close.created' || prior.eventType === 'day_close.created' ||
    (changesCash(event) && changesCash(prior))
}

/**
 * Derive dependencies in the same durable outbox write transaction, not from
 * wall clock ordering. Preserve catalog lifecycle barriers and the cash/close
 * order within a store. Unrelated catalog and contact events stay independent.
 */
export function syncCausalPredecessors(event: Event, pending: SyncOutboxRecord[]): string[] | undefined {
  const ids = productIds(event)
  if (ids.size === 0 && !financialEvents.has(event.eventType)) return undefined
  const candidates = pending.filter(prior =>
    financialBarrier(event, prior) ||
    ((isLifecycleBarrier(event) || isLifecycleBarrier(prior) ||
      (isCatalogMutation(event) && isCatalogMutation(prior))) &&
      [...productIds(prior)].some(id => ids.has(id))),
  )
  // A predecessor that is itself covered by another predecessor need not be
  // repeated. Keep all unmatched legacy records, and do not drop conflicts.
  const covered = new Set(candidates.flatMap(prior => prior.causalPredecessorKeys ?? []))
  return candidates.filter(prior => !covered.has(prior.idempotencyKey)).map(prior => prior.idempotencyKey)
}
