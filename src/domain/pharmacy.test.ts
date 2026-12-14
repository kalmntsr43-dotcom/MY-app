import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { filterLot } from '../features/pharmacy/workspace'
import { db } from '../data/db'
import { pendingPharmacy, reservePharmacy, type Command } from '../data/pharmacyCloud'
import { saveDefinitions, parseSheet, preview } from '../features/pharmacy/catalog'
import { readFirstRunDraft, saveFirstRunDraft } from '../features/onboarding/onboardingDraft'
import { completeFirstRun } from './setup'
import { createPurchase, createSale, recordDamage } from './operations'
import {
  allocate,
  decodeScan,
  definition,
  identity,
  matches,
  pharmacySearch,
  multiply,
  units,
  type Definition,
  type Lot,
} from './pharmacy'
import type { Product, Store } from './types'

const d: Definition = {
  name: 'اختبار',
  category: 'دواء',
  base: 'حبة',
  middle: 'شريط',
  factor: '١٠',
  pack: 'علبة',
  count: '3',
  price: '20',
  source: 'اختبار فقط',
  split: 'نعم',
  rule: 'مسموح دون وصفة',
}
const p: Product = { ...definition(d), id: 'product', storeId: 'store', createdAt: '', updatedAt: '' }
const today = '2026-12-13'
const lot: Lot = {
  id: 'later',
  number: 'B',
  productId: p.id,
  quantity: 30,
  expires: '2027-04-01',
  status: 'active',
}
const earlier: Lot = { ...lot, id: 'earlier', number: 'A', expires: '2026-12-14' }
describe('Pharmacy catalog and dispensing', () => {
  it('uses existing draft storage for the new activity', () => {
    let raw = ''
    const storage = {
      getItem: () => raw,
      setItem: (_key: string, value: string) => {
        raw = value
      },
      removeItem: () => {
        raw = ''
      },
    }
    saveFirstRunDraft(
      {
        storeId: 'store',
        storeName: 'اختبار',
        activity: 'pharmacy',
        openingCash: '0',
        idempotencyKey: 'setup',
      },
      storage,
    )
    expect(readFirstRunDraft(storage)?.activity).toBe('pharmacy')
  })
  it('converts full packs and strips without rounding', () => {
    expect(units(p.attributes!)).toEqual([
      { label: 'حبة', factor: 1 },
      { label: 'شريط', factor: 10 },
      { label: 'علبة', factor: 30 },
    ])
    expect(allocate(p, [lot], today, 1, 10)).toEqual([{ lot: lot.id, quantity: 10 }])
    expect(multiply(30, p.retailPrice)).toBe(600)
  })
  it.each(['1.5', '0', '-1', '1e2', '9007199254740992'])('refuses invalid factors %s', (factor) => {
    expect(() => definition({ ...d, factor })).toThrow()
  })
  it('disallows unverified splits, conflicting labels, unknown or prescription-only sales', () => {
    expect(() => definition({ ...d, source: '' })).toThrow()
    expect(() => definition({ ...d, pack: d.middle })).toThrow()
    for (const rule of ['غير متحقق', 'يتطلب وصفة']) {
      expect(() => allocate({ ...p, attributes: { ...p.attributes, rule } }, [lot], today, 1, 30)).toThrow()
    }
    expect(() =>
      allocate({ ...p, attributes: { ...p.attributes, split: 'لا' } }, [lot], today, 1, 10),
    ).toThrow()
    expect(() => allocate(p, [lot], today, 0.5, 10)).toThrow()
    expect(() => allocate(p, [lot], today, 1, 12)).toThrow()
    expect(() => multiply(Number.MAX_SAFE_INTEGER, 2)).toThrow()
  })
  it.each([30, 60, 90])('includes the exact %i-day boundary without including expired lots', (limit) => {
    for (const offset of [-1, 0, 1, limit, limit + 1]) {
      const expires = new Date(Date.parse(today) + offset * 86400000).toISOString().slice(0, 10)
      expect(filterLot({ ...lot, expires }, today, String(limit))).toBe(offset > 0 && offset <= limit)
    }
  })
  it('allocates by expiry and never assembles a sealed pack from remnants', () => {
    expect(allocate(p, [lot, earlier], today, 4, 10)).toEqual([
      { lot: 'earlier', quantity: 30 },
      { lot: 'later', quantity: 10 },
    ])
    expect(() =>
      allocate(
        p,
        [
          { ...lot, quantity: 20 },
          { ...earlier, quantity: 10 },
        ],
        today,
        1,
        30,
      ),
    ).toThrow()
    expect(allocate(p, [{ ...earlier, quantity: 4 }, lot], today, 1, 10)).toEqual([
      { lot: 'later', quantity: 10 },
    ])
  })
  it.each(['held', 'damaged', 'recalled'] as const)('blocks %s lots', (status) => {
    expect(() => allocate(p, [{ ...lot, status }], today, 1, 1)).toThrow()
  })
  it('blocks stale, wrong product and expired stock', () => {
    expect(() =>
      allocate(
        p,
        [
          { ...earlier, expires: today },
          { ...lot, productId: 'other' },
        ],
        today,
        1,
        1,
      ),
    ).toThrow()
    expect(() => allocate(p, [lot], '', 1, 1)).toThrow()
    expect(() => allocate(p, [lot], today, 1, 1, { barcode: 'other' })).toThrow()
  })
  it('PHARM06-001 rejects impossible calendar dates and invalid lot quantities without offering them for dispensing', () => {
    for (const expires of ['2027-02-29','2027-02-30','2027-04-31','2027-4-01','2027-04-01T12:00:00Z']) {
      expect(() => allocate(p,[{...lot,expires}],today,1,1)).toThrow('لا توجد كمية صالحة كافية')
      expect(filterLot({...lot,expires},today,'90')).toBe(false)
    }
    for (const invalidToday of ['2026-11-31','2026-12-32','2026-12-13T00:00:00Z']) {
      expect(() => allocate(p,[lot],invalidToday,1,1)).toThrow()
    }
    for (const quantity of [1.5,Number.MAX_SAFE_INTEGER+1,Infinity]) {
      expect(() => allocate(p,[{...lot,quantity}],today,1,1)).toThrow()
    }
    expect(allocate(p,[{...lot,expires:'2028-02-29'}],today,1,1)).toEqual([{lot:lot.id,quantity:1}])
  })
  it('parses GS1 fixed and variable fields, separators, check digit and dates', () => {
    const barcode = '00000000000000'
    const value = { barcode, expires: '2028-02-29', number: 'T01', serial: 'X' }
    expect(decodeScan(']d201' + barcode + '1728022910T01\x1d21X')).toEqual(value)
    expect(decodeScan('(01)' + barcode + '(10)T01(17)280229(21)X')).toEqual(value)
    expect(() => decodeScan('(01)' + barcode + '(17)270229')).toThrow()
    expect(() => decodeScan('(01)00000000000001')).toThrow()
  })
  it('requires the received serial and uses it only to break ties on the FEFO date', () => {
    const pack = { ...lot, serial: 'TEST-2' }
    const first = { ...lot, id: 'first', serial: 'TEST-1' }
    const product = { ...p, barcode: 'test' }
    const scan = { barcode: 'test', serial: 'TEST-2' }
    expect(() => allocate(product, [pack], today, 1, 30)).toThrow(/التسلسلي/)
    expect(() => allocate(product, [first], today, 1, 30, scan)).toThrow(/التسلسلي/)
    expect(() => allocate(product, [earlier, pack], today, 1, 30, scan)).toThrow(/التسلسلي/)
    expect(allocate(product, [first, pack], today, 1, 30, scan)).toEqual([{ lot: pack.id, quantity: 30 }])
    expect(() => allocate(product, [lot], today, 1, 30, scan)).toThrow('الرقم التسلسلي غير مسجل')
  })
  it('searches comparable products by all pharmacy keys', () => {
    const item = {
      ...p,
      barcode: 'TEST',
      attributes: { ...p.attributes, scientific: 'SCI', ingredient: 'ING', maker: 'MAK', strength: 'STR' },
    }
    for (const q of ['اختبار', 'sci', 'ing', 'test', 'mak', 'str']) expect(matches(item, q)).toBe(true)
    expect(identity(item)).not.toBe(identity(p))
  })
  it('keeps all pharmacy fields, phrase boundaries, order and the 40-row invoice limit on large catalogs', () => {
    const products = Array.from({length:10000}, (_,i) => ({
      ...p, id:String(i), barcode:'RX'+i, attributes:{...p.attributes, strength:'20MG', ingredient:'دواء'},
    }))
    const indexed = pharmacySearch(products)
    for (const query of ['', ' اختبار ', 'rx9999 20mg', 'دواء', 'لا يوجد']) {
      const expected = products.filter(product => matches(product, query))
      expect(indexed(query).map(row => row.id)).toEqual(expected.map(row => row.id))
      expect(indexed(query, 40)).toEqual(expected.slice(0, 40))
    }
    expect(indexed('RX9999 20mg')[0]).toBe(products[9999])
  })
  it('requires unambiguous headers and protects leading zeros', () => {
    expect(
      parseSheet([
        ['الاسم التجاري', 'سعر الوحدة الأساسية', 'الباركود'],
        ['اختبار', 5, '001'],
      ])[0].barcode,
    ).toBe('001')
    expect(() =>
      parseSheet([
        ['الاسم التجاري', 'سعر الوحدة الأساسية', 'الباركود'],
        ['اختبار', 5, 1],
      ]),
    ).toThrow()
    expect(() => parseSheet([['الاسم التجاري', 'سعر الوحدة الأساسية', 'الاسم التجاري']])).toThrow()
    expect(preview([d, d], [])[1].error).toContain('مكرر')
  })
})
describe('Transactional pharmacy client', () => {
  let store: Store
  beforeEach(async () => {
    await db.delete()
    await db.open()
    store = await completeFirstRun({
      storeId: p.storeId,
      activity: 'pharmacy',
      ownerUserId: 'owner',
      storeName: 'اختبار',
      idempotencyKey: 'key',
      openingCash: 1000,
      inventory: [],
      customerDebts: [],
      supplierDebts: [],
    })
  })
  it('rolls back entire import and outbox on duplicate, including concurrent creates', async () => {
    await expect(saveDefinitions(store.id, [d, d])).rejects.toThrow()
    expect(await db.products.count()).toBe(0)
    expect(await db.syncOutbox.count()).toBe(1)
    const result = await Promise.allSettled([saveDefinitions(store.id, [d]), saveDefinitions(store.id, [d])])
    expect(result.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(await db.products.count()).toBe(1)
    expect(
      (
        await db.syncOutbox
          .where('storeId')
          .equals(store.id)
          .filter((row) => row.eventType === 'product.created')
          .first()
      )?.payload.product,
    ).toMatchObject({ quantity: 0, attributes: { factor: '10', pharmacy: '1' } })
  })
  it('keeps offline generic inventory operations from bypassing pharmacy transactions', async () => {
    const [item] = await saveDefinitions(store.id, [d])
    const base = { storeId: store.id, cashPaid: 10, creditPaid: 0, idempotencyKey: 'bypass' }
    await expect(
      createPurchase({ ...base, lines: [{ productId: item.id, quantity: 1, unitCost: 10 }] }),
    ).rejects.toThrow('التشغيلات')
    await db.products.update(item.id, { quantity: 30, stockValue: 300 })
    await expect(
      createSale({ ...base, lines: [{ productId: item.id, quantity: 1, unitPrice: 10 }] }),
    ).rejects.toThrow('التشغيلات')
    await expect(recordDamage({ ...base, productId: item.id, quantity: 1 })).rejects.toThrow()
    expect((await db.products.get(item.id))?.quantity).toBe(30)
    expect(await db.stockMovements.count()).toBe(0)
    expect((await db.cashAccounts.toArray())[0].balance).toBe(1000)
  })
  it('recovers exactly the original key after browser restart, scoped to store and actor', async () => {
    const cmd: Command = {
      kind: 'sale',
      payment: 'cash',
      today,
      lines: [{ productId: p.id, price: 20, factor: 1, quantity: 1 }],
    }
    await expect(reservePharmacy(store, cmd)).rejects.toThrow('مزامنة')
    await db.syncOutbox.clear()
    const intent = await reservePharmacy(store, cmd)
    db.close()
    await db.open()
    expect((await reservePharmacy(store, cmd)).idempotencyKey).toBe(intent.idempotencyKey)
    await expect(reservePharmacy(store, { ...cmd, payment: 'credit' })).rejects.toThrow()
    expect(await pendingPharmacy({ ...store, ownerUserId: 'other' })).toBeUndefined()
    expect(await pendingPharmacy({ ...store, id: 'other' })).toBeUndefined()
  })
  it('rejects cashier catalog writes', async () => {
    await db.stores.update(store.id, { role: 'cashier' })
    await expect(saveDefinitions(store.id, [d])).rejects.toThrow('مصرح')
  })
})
