import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '../data/db'
import { createCustomer, createSupplier } from './contacts'

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('جهات الاتصال وطابور المزامنة', () => {
  it('يحفظ العميل والمورد مع أحداث مزامنة داخل المعاملة نفسها', async () => {
    const customer = await createCustomer({ storeId: 'store-1', name: ' أحمد ', phone: '777123456', creditLimit: 500 })
    const supplier = await createSupplier({ storeId: 'store-1', name: ' مورد الجملة ', phone: '711123456' })
    expect(await db.customers.get(customer.id)).toMatchObject({ name: 'أحمد', creditLimit: 500 })
    expect(await db.suppliers.get(supplier.id)).toMatchObject({ name: 'مورد الجملة' })
    const events = await db.syncOutbox.where('storeId').equals('store-1').toArray()
    expect(events.map((event) => event.eventType).sort()).toEqual(['customer.created', 'supplier.created'])
  })

  it('يتراجع عن إنشاء العميل إذا فشل تسجيل حدث الطابور', async () => {
    const add = vi.spyOn(db.syncOutbox, 'add').mockRejectedValueOnce(new Error('queue_failed'))
    await expect(createCustomer({ storeId: 'store-1', name: 'عميل اختبار' })).rejects.toThrow('queue_failed')
    expect(await db.customers.where('storeId').equals('store-1').count()).toBe(0)
    add.mockRestore()
  })

  it('يرفض بيانات جهة الاتصال غير الصالحة قبل الحفظ', async () => {
    await expect(createCustomer({ storeId: 'store-1', name: ' ', creditLimit: 10 })).rejects.toThrow('اسم العميل')
    await expect(createCustomer({ storeId: 'store-1', name: 'عميل', creditLimit: -1 })).rejects.toThrow('حد الدين')
    await expect(createSupplier({ storeId: 'store-1', name: ' ' })).rejects.toThrow('اسم المورد')
    expect(await db.syncOutbox.count()).toBe(0)
  })
})
