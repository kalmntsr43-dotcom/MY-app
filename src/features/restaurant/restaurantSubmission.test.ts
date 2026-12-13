import { describe, expect, it, vi } from 'vitest'
import { decodeRestaurantDraft, resolveRestaurantAttempt, prepareRestaurantAttempt, readRestaurantAttempt, prepareSettlementAttempt, readSettlementAttempt, repriceRestaurantLines } from './restaurantSubmission'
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
