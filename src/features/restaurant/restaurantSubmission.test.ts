import { describe, expect, it, vi } from 'vitest'
import { decodeRestaurantDraft, resolveRestaurantAttempt, prepareRestaurantAttempt, readRestaurantAttempt, prepareSettlementAttempt, readSettlementAttempt, repriceRestaurantLines, restaurantFailureMessage } from './restaurantSubmission'
describe('restaurant order confirmation boundary', () => {
  it('does not create a new key or accept a pending attempt offline', () => {
    const make=vi.fn(()=> 'new-key')
    const pending={key:'original-key',fingerprint:'original'}
    expect(()=>resolveRestaurantAttempt(false,'original',null,make)).toThrow()
    expect(()=>resolveRestaurantAttempt(false,'original',pending,make)).toThrow()
    expect(make).not.toHaveBeenCalled()
  })
  it('reuses exactly the original key and immutable payload after reconnection', () => {
    const make=vi.fn(()=> 'new-key')
    const pending={key:'original-key',fingerprint:'original'}
    expect(resolveRestaurantAttempt(true,'original',pending,make)).toEqual(pending)
    expect(()=>resolveRestaurantAttempt(true,'changed',pending,make)).toThrow()
    expect(make).not.toHaveBeenCalled()
    expect(resolveRestaurantAttempt(true,'new',null,make)).toEqual({key:'new-key',fingerprint:'new'})
    expect(make).toHaveBeenCalledTimes(1)
  })
})

describe('E18 durable local attempts',()=>{
  const actor={userId:'owner-a',role:'owner' as const}
  const fingerprint=JSON.stringify({lines:[{id:'line'}]})
  it('persists an unconfirmed offline key and recovers the same payload',()=>{
    const pending=prepareRestaurantAttempt(fingerprint,null,actor,()=> 'offline-key')
    const restored=readRestaurantAttempt(JSON.stringify(pending),actor)
    expect(prepareRestaurantAttempt(fingerprint,restored,actor,()=> 'different')).toEqual(pending)
    expect(()=>prepareRestaurantAttempt('changed',restored,actor,()=> 'different')).toThrow()
  })
  it('blocks corrupt and differently attributed receipts',()=>{
    const pending=prepareRestaurantAttempt(fingerprint,null,actor,()=> 'offline-key')
    expect(()=>readRestaurantAttempt(JSON.stringify(pending),{...actor,userId:'another'})).toThrow()
    expect(()=>readRestaurantAttempt('{invalid',actor)).toThrow()
  })
  it('retains settlement amount, customer and original posting date',()=>{
    const pending={orderId:'order-1',dateKey:'2026-12-13',cashPaid:500,customerId:'customer-a',actorScope:actor}
    const restored=readSettlementAttempt(JSON.stringify(pending),actor)
    expect(prepareSettlementAttempt({...pending,dateKey:'2026-12-14'},restored)).toEqual(pending)
    expect(()=>prepareSettlementAttempt({...pending,cashPaid:600},restored)).toThrow()
    expect(()=>readSettlementAttempt(JSON.stringify(pending),{...actor,role:'cashier'})).toThrow()
  })
})

it('E18 reprices identical items without changing the original draft',()=>{
  const lines=[{id:'line',menuItemId:'item',itemNameSnapshot:'Meal',portionId:'portion',portionLabelSnapshot:'One',quantity:2,unitPriceYer:500,addons:[{addonId:'addon',labelSnapshot:'Extra',unitPriceYer:100}],lineTotalYer:1200}]
  const menu=[{id:'item',name:'Meal',category:'Food',active:true,createdAt:'',updatedAt:'',portions:[{id:'portion',label:'One',priceYer:700}],addons:[{id:'addon',label:'Extra',priceYer:200}]}]
  expect(repriceRestaurantLines(lines,menu)[0]).toMatchObject({id:'line',quantity:2,unitPriceYer:700,lineTotalYer:1800})
  expect(lines[0].lineTotalYer).toBe(1200)
  expect(()=>repriceRestaurantLines(lines,[])).toThrow()
})

it('restores only the original validated restaurant draft, without repricing or key changes', () => {
  const lines=[{id:'line',menuItemId:'item',itemNameSnapshot:'Meal',portionId:'portion',portionLabelSnapshot:'One',quantity:2,unitPriceYer:500,addons:[{addonId:'addon',labelSnapshot:'Extra',unitPriceYer:100}],lineTotalYer:1200}]
  const pending={key:'original',fingerprint:JSON.stringify({lines,customerLabel:'عميل',tableLabel:'سفري',note:'ملاحظة'})}
  expect(decodeRestaurantDraft(pending)).toEqual({lines,customerLabel:'عميل',tableLabel:'سفري',note:'ملاحظة'})
  expect(pending.key).toBe('original')
  expect(decodeRestaurantDraft({...pending,fingerprint:JSON.stringify({lines,customerLabel:3})})).toEqual({lines,customerLabel:'',tableLabel:'',note:''})
  expect(()=>decodeRestaurantDraft({...pending,fingerprint:JSON.stringify({lines:[]})})).toThrow()
  expect(()=>decodeRestaurantDraft({...pending,fingerprint:JSON.stringify({lines:[{...lines[0],lineTotalYer:99}]})})).toThrow()
})

describe('restaurant failure diagnostics', () => {
  const fallback = 'تعذر تأكيد الطلب؛ احتفظ بالمحاولة الأصلية.'
  it.each(['PGRST202','42883'])('identifies unavailable server function %s', code => {
    expect(restaurantFailureMessage({code,message:'internal signature',details:'private'},fallback)).toContain('غير متاحة على الخادم')
    expect(restaurantFailureMessage({code,message:'internal signature',details:'private'},fallback)).toContain(code)
  })
  it.each(['42501','PGRST301','PGRST303'])('explains authorization rejection %s without exposing server data', code => {
    const message=restaurantFailureMessage({code,message:'private customer',details:'secret'},fallback)
    expect(message).toContain('صلاحية العملية')
    expect(message).not.toContain('private')
    expect(message).not.toContain('secret')
  })
  it('does not claim the operation failed to commit when a response is lost', () => {
    expect(restaurantFailureMessage({message:'TypeError: Failed to fetch'},fallback)).toContain('لا يمكن تأكيد نتيجة العملية الآن')
    expect(restaurantFailureMessage(new Error('Failed to fetch'),fallback)).toContain('المحاولة الأصلية')
  })
  it('keeps known price conflicts and local validation errors specific', () => {
    expect(restaurantFailureMessage({message:'restaurant_order_price_conflict_uncommitted'},fallback)).toContain('راجع الأسعار')
    expect(restaurantFailureMessage(new Error('اختر العميل'),fallback)).toBe('اختر العميل')
  })
  it('preserves unknown server code but not raw message, details or hint', () => {
    expect(restaurantFailureMessage({code:'P0001',message:'secret token',details:'private',hint:'private'},fallback)).toBe(fallback+' (رمز الخادم: P0001)')
    expect(restaurantFailureMessage(null,fallback)).toBe(fallback)
  })
})

it('REST06 explains financial guard failures without exposing database internals',()=>{
  for(const [message,expected] of [
    ['restaurant_settlement_date_invalid','تاريخ التحصيل'],
    ['party_balance_does_not_match_debt_ledger','غير متطابق'],
    ['restaurant_invoice_debt_mismatch','غير متطابق'],
    ['restaurant_cash_balance_out_of_safe_range','غير صالح حسابياً'],
    ['restaurant_total_out_of_safe_range','غير صالح حسابياً'],
    ['restaurant_refund_amount_invalid','غير صالح حسابياً'],
  ]) {
    const result=restaurantFailureMessage({code:'P0001',message,details:'private'},'fallback')
    expect(result).toContain(expected)
    expect(result).not.toContain('private')
  }
})
