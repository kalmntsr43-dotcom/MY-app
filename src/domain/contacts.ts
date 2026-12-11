import { db } from '../data/db'
import { enqueueSyncEvent } from '../data/syncOutbox'
import type { Customer, EntityId, Supplier } from './types'

export interface CreateCustomerInput {
  storeId: EntityId
  name: string
  phone?: string
  creditLimit?: number
}

export interface CreateSupplierInput {
  storeId: EntityId
  name: string
  phone?: string
}

export async function createCustomer(input: CreateCustomerInput): Promise<Customer> {
  const name = input.name.trim()
  const creditLimit = input.creditLimit ?? 0
  if (!name) throw new Error('يرجى إدخال اسم العميل')
  if (!Number.isSafeInteger(creditLimit) || creditLimit < 0) throw new Error('حد الدين يجب أن يكون عدداً صحيحاً غير سالب')
  const timestamp = new Date().toISOString()
  const customer: Customer = {
    id: crypto.randomUUID(),
    storeId: input.storeId,
    createdAt: timestamp,
    updatedAt: timestamp,
    name,
    phone: input.phone?.trim() || undefined,
    creditLimit,
    balance: 0,
  }
  await db.transaction('rw', [db.customers, db.stores, db.syncOutbox], async () => {
    await db.customers.put(customer)
    await enqueueSyncEvent({
      storeId: input.storeId,
      eventType: 'customer.created',
      idempotencyKey: `customer:create:${customer.id}`,
      payload: { schemaVersion: 1, customer },
    })
  })
  return customer
}

export async function createSupplier(input: CreateSupplierInput): Promise<Supplier> {
  const name = input.name.trim()
  if (!name) throw new Error('يرجى إدخال اسم المورد')
  const timestamp = new Date().toISOString()
  const supplier: Supplier = {
    id: crypto.randomUUID(),
    storeId: input.storeId,
    createdAt: timestamp,
    updatedAt: timestamp,
    name,
    phone: input.phone?.trim() || undefined,
    balance: 0,
  }
  await db.transaction('rw', [db.suppliers, db.stores, db.syncOutbox], async () => {
    await db.suppliers.put(supplier)
    await enqueueSyncEvent({
      storeId: input.storeId,
      eventType: 'supplier.created',
      idempotencyKey: `supplier:create:${supplier.id}`,
      payload: { schemaVersion: 1, supplier },
    })
  })
  return supplier
}
