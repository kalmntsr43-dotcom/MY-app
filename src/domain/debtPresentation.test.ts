import { describe, expect, it } from 'vitest'
import { debtSourceLabel } from './debtPresentation'
describe('debt display classification without ledger reclassification', () => {
  it('labels previous and independent balances without implying an invoice or loan', () => {
    expect(debtSourceLabel({referenceId:'store',partyType:'customer'},'store')).toBe('رصيد مستقل بلا فاتورة')
    expect(debtSourceLabel({referenceId:'store',partyType:'supplier'},'store')).toBe('رصيد مستقل بلا فاتورة')
    expect(debtSourceLabel({referenceId:'invoice',partyType:'customer'},'store')).toBe('دين فاتورة بيع')
    expect(debtSourceLabel({referenceId:'invoice',partyType:'supplier'},'store')).toBe('دين فاتورة شراء')
  })
})
