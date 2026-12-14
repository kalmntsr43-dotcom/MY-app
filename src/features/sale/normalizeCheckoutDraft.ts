import type { CartCheckoutDetails } from './posSearch'

type Fields = Pick<CartCheckoutDetails,'discountInput'|'settlementType'|'paidAmountInput'>

/** Correct only restricted or out-of-range fields. A valid draft is a fixed point. */
export function normalizeCheckoutDraft(draft: Fields, total: number, allowDiscount: boolean, allowCredit: boolean): Partial<Fields> | null {
  const patch: Partial<Fields> = {}
  if (!allowDiscount && draft.discountInput > 0) patch.discountInput = 0
  if (!allowCredit && draft.settlementType === 'آجل') patch.settlementType = 'نقد'
  const cash = (patch.settlementType ?? draft.settlementType) === 'نقد'
  if ((cash || draft.paidAmountInput > total) && !Object.is(draft.paidAmountInput, total)) patch.paidAmountInput = total
  return Object.keys(patch).length ? patch : null
}
