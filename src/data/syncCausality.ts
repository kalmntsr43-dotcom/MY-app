import type { SyncOutboxRecord } from './db'

type Event = Pick<SyncOutboxRecord, 'eventType' | 'payload'>
function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}
function productIds(event: Event): Set<string> {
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
function isLifecycleBarrier(event: Event): boolean {
  return event.eventType === 'product.archived' || event.eventType === 'productVariant.archived' ||
    ((event.eventType === 'product.updated' || event.eventType === 'productVariant.updated') &&
      typeof event.payload.reactivationSourceEventKey === 'string')
}

/**
 * Derive dependencies inside the same outbox write transaction, not from wall
 * clock ordering (timestamps can tie or be synthetic). Only catalog lifecycle
 * barriers impose additional causal edges; independent products stay parallel.
 */
export function stockLifecyclePredecessors(event: Event, pending: SyncOutboxRecord[]): string[] | undefined {
  const ids = productIds(event)
  if (ids.size === 0) return undefined
  const candidates = pending.filter(prior =>
    (isLifecycleBarrier(event) || isLifecycleBarrier(prior)) &&
    [...productIds(prior)].some(id => ids.has(id)),
  )
  // A predecessor that is itself covered by another predecessor need not be
  // repeated. Keep all unmatched legacy records, and do not drop conflicts.
  const covered = new Set(candidates.flatMap(prior => prior.causalPredecessorKeys ?? []))
  return candidates.filter(prior => !covered.has(prior.idempotencyKey)).map(prior => prior.idempotencyKey)
}
