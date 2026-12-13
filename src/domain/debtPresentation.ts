import type { Debt } from './types'

// Legacy initial balances and independent balance entries share this reference.
// Never infer a loan, sale, or historical origin when the ledger does not record it.
export function debtSourceLabel(debt: Pick<Debt, 'referenceId' | 'partyType'>, storeId: string): string {
  if (debt.referenceId === storeId) return 'رصيد مستقل بلا فاتورة'
  return debt.partyType === 'customer' ? 'دين فاتورة بيع' : 'دين فاتورة شراء'
}

export function debtStatementLabel(debt: Pick<Debt, 'referenceId' | 'partyType' | 'note'>, storeId: string): string {
  const source = debtSourceLabel(debt, storeId)
  return debt.note ? source + ' · ' + debt.note : source
}
