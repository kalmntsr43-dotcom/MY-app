type Row = Record<string, unknown>
type Kind = 'sale' | 'purchase'
type LocalPlan = { stock: Array<{lineId: string; localId: string}>; cash: string | null }
export type MovementMapping = { entityType: 'stockMovement' | 'cashMovement'; localId: string; remoteId: string }
function fail(): never { throw new Error('تعذر مطابقة حركات الفاتورة بأمان؛ بقي الحدث محفوظاً للمراجعة.') }
function row(v: unknown): Row { if (!v || typeof v !== 'object' || Array.isArray(v)) return fail(); return v as Row }
function id(v: unknown): string { if (typeof v !== 'string' || !v.trim() || v.length > 128) return fail(); return v }
function list(v: unknown): Row[] { if (!Array.isArray(v)) return fail(); return v.map(row) }
function unique(ids: string[]) { if (new Set(ids).size !== ids.length) fail() }

export function planInvoiceMovements(kind: Kind, storeId: string, document: Row, payload: Row): LocalPlan {
  const lines = list(document.lines), movements = list(payload.stockMovements), cash = list(payload.cashMovements)
  if (!lines.length || movements.length !== lines.length) fail()
  unique(lines.map(l => id(l.lineId))); unique(movements.map(m => id(m.id)))
  const unused = new Set(movements)
  const stock = lines.map(line => {
    const lineId = id(line.lineId)
    const matches = [...unused].filter(m => m.storeId === storeId && m.referenceId === document.id &&
      m.type === kind && m.productId === line.productId && (m.variantId ?? null) === (line.variantId ?? null) &&
      m.quantityChange === (kind === 'sale' ? -Number(line.quantity) : line.quantity) &&
      m.costImpact === (kind === 'sale' ? -Number(line.cost) : line.lineTotal) &&
      (m.sourceLineId == null || m.sourceLineId === lineId))
    const explicit = matches.filter(m => m.sourceLineId === lineId)
    // Legacy events without line identities must be unambiguous. Never guess a pairing.
    const candidates = explicit.length ? explicit : matches
    if (candidates.length !== 1) return fail()
    const movement = candidates[0]; unused.delete(movement)
    return { lineId, localId: id(movement.id) }
  })
  if (typeof document.cashPaid !== 'number' || !Number.isSafeInteger(document.cashPaid) || document.cashPaid < 0) fail()
  if (document.cashPaid === 0) { if (cash.length) fail(); return { stock, cash: null } }
  if (cash.length !== 1 || cash[0].storeId !== storeId || cash[0].referenceId !== document.id ||
      cash[0].type !== kind || cash[0].amount !== document.cashPaid ||
      cash[0].direction !== (kind === 'sale' ? 'in' : 'out')) fail()
  return { stock, cash: id(cash[0].id) }
}

export function resolveInvoiceMovementReceipts(plan: LocalPlan, result: Row): MovementMapping[] {
  const receipts = list(result.stockMovementReceipts)
  if (receipts.length !== plan.stock.length) fail()
  unique(receipts.map(r => id(r.lineId))); unique(receipts.map(r => id(r.remoteId)))
  const byLine = new Map(receipts.map(r => [r.lineId, id(r.remoteId)]))
  const mappings: MovementMapping[] = plan.stock.map(m => ({
    entityType: 'stockMovement', localId: m.localId, remoteId: id(byLine.get(m.lineId)),
  }))
  if (plan.cash) mappings.push({entityType: 'cashMovement', localId: plan.cash, remoteId: id(result.cashMovementRemoteId)})
  else if (result.cashMovementRemoteId !== null) fail()
  return mappings
}
