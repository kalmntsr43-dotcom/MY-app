import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../../data/db'
import { completeFirstRun } from '../../domain/setup'
import { loadCatalogSnapshot } from '../products/loadCatalogSnapshot'
import { loadInventorySnapshot } from './loadInventorySnapshot'

beforeEach(async () => { await db.delete(); await db.open() })

describe('catalog and inventory read snapshots', () => {
  it('preserves archived visibility, stock filters and exact persisted values without writing', async () => {
    for (const storeId of ['shop-a','shop-b']) {
      await completeFirstRun({storeName:storeId,activity:'grocery',openingCash:0,inventory:[
        {name:'سكر '+storeId,quantity:10,costPerUnit:100,retailPrice:150},
        {name:'شاي '+storeId,quantity:5,costPerUnit:200,retailPrice:250}
      ],customerDebts:[],supplierDebts:[],storeId,ownerUserId:'owner-'+storeId,idempotencyKey:'setup-'+storeId})
    }
    const items = await db.products.where('storeId').equals('shop-a').toArray()
    const active = items.find(p=>p.name.startsWith('سكر'))!
    const archived = items.find(p=>p.name.startsWith('شاي'))!
    await db.products.update(archived.id,{archived:true})
    const before = await Promise.all([db.products.toArray(),db.stockMovements.toArray(),db.cashMovements.toArray(),db.syncOutbox.toArray()])
    const catalog = await loadCatalogSnapshot('shop-a',false)
    expect(catalog.products.map(p=>p.id)).toEqual([active.id])
    expect((await loadCatalogSnapshot('shop-a',true)).products.map(p=>p.id).sort()).toEqual([active.id,archived.id].sort())
    const inventory=await loadInventorySnapshot('shop-a',active.id)
    expect(inventory.products).toHaveLength(1)
    expect(inventory.products[0]).toMatchObject({id:active.id,quantity:10,stockValue:1000})
    expect(inventory.movements).toHaveLength(1)
    expect(inventory.movements.every(row=>row.storeId==='shop-a'&&row.productId===active.id)).toBe(true)
    expect((await loadInventorySnapshot('shop-a','')).movements).toHaveLength(2)
    expect((await loadCatalogSnapshot('shop-b',false)).products.every(p=>p.storeId==='shop-b')).toBe(true)
    expect(await Promise.all([db.products.toArray(),db.stockMovements.toArray(),db.cashMovements.toArray(),db.syncOutbox.toArray()])).toEqual(before)
  })
})
