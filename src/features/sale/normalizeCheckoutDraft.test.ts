import { expect, it } from 'vitest'
import { normalizeCheckoutDraft } from './normalizeCheckoutDraft'

it('preserves partial credit and consolidates the legacy cart clamps without changing totals',()=>{
  for(const allowDiscount of [true,false]) for(const allowCredit of [true,false]) {
    for(const settlementType of ['نقد','آجل'] as const) for(const paidAmountInput of [0,60,100,125]) {
      const initial={discountInput:10,settlementType,paidAmountInput}
      const corrected={...initial,...normalizeCheckoutDraft(initial,100,allowDiscount,allowCredit)}
      const credit=allowCredit && settlementType==='آجل'
      expect(corrected).toEqual({discountInput:allowDiscount?10:0,settlementType:credit?'آجل':'نقد',paidAmountInput:credit?Math.min(100,paidAmountInput):100})
      expect(normalizeCheckoutDraft(corrected,100,allowDiscount,allowCredit)).toBeNull()
    }
  }
})
