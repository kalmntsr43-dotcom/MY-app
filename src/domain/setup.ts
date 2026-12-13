import { db } from '../data/db'
import { enqueueSyncEvent } from '../data/syncOutbox'
import { adenDateKey } from './ledger'
import { arabicDigitsToEnglish, parseIntegerAmount } from './money'
import type {
  CashAccount,
  CashMovement,
  Customer,
  Debt,
  OperationLog,
  Product,
  Store,
  StockMovement,
  Supplier,
} from './types'

export interface OpeningInventoryItem {
  name: string
  quantity: string | number
  costPerUnit: string | number
  retailPrice?: string | number
  barcode?: string
}

export interface OpeningCustomerDebt {
  name: string
  phone?: string
  amount: string | number
}

export interface OpeningSupplierDebt {
  name: string
  phone?: string
  amount: string | number
}

export interface SetupInput {
  storeName: string
  activity: Store['activity']
  openingCash: string | number
  inventory: OpeningInventoryItem[]
  customerDebts: OpeningCustomerDebt[]
  supplierDebts: OpeningSupplierDebt[]
  preventNegativeStock?: boolean
  dateKey?: string
  idempotencyKey: string
  storeId: string
  ownerUserId: string
}

const uuid = () => crypto.randomUUID()
const now = () => new Date().toISOString()

function assertSetupIdentity(priorStore: Store | undefined, input: SetupInput): Store {
  if (!priorStore) {
    throw new Error('سجل عملية الإعداد موجود لكن المحل المرتبط به غير موجود؛ أوقفنا التكرار لحماية البيانات.')
  }
  if (
    priorStore.id !== input.storeId ||
    priorStore.storeId !== input.storeId ||
    priorStore.ownerUserId !== input.ownerUserId
  ) {
    throw new Error('مفتاح منع التكرار مستخدم لمحل أو حساب مختلف؛ لم نُعد استخدام المحل ولم نغيّر أي بيانات.')
  }
  return priorStore
}

async function createSetupFingerprint(input: SetupInput): Promise<string> {
  // Hash the normalized setup payload so retries cannot silently reuse a key
  // for different opening balances, products, parties, or store settings.
  const canonicalPayload = JSON.stringify({
    storeId: input.storeId,
    ownerUserId: input.ownerUserId,
    storeName: input.storeName.trim(),
    activity: input.activity,
    openingCash: normalizeInteger(input.openingCash),
    preventNegativeStock: input.preventNegativeStock ?? true,
    explicitDateKey: input.dateKey ?? null,
    inventory: input.inventory.map((item) => ({
      name: item.name.trim(),
      quantity: normalizeInteger(item.quantity),
      costPerUnit: normalizeInteger(item.costPerUnit),
      retailPrice: normalizeInteger(item.retailPrice ?? 0),
      barcode: item.barcode?.trim() || null,
    })),
    customerDebts: input.customerDebts.map((item) => ({
      name: item.name.trim(),
      phone: item.phone?.trim() || null,
      amount: normalizeInteger(item.amount),
    })),
    supplierDebts: input.supplierDebts.map((item) => ({
      name: item.name.trim(),
      phone: item.phone?.trim() || null,
      amount: normalizeInteger(item.amount),
    })),
  })
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonicalPayload))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function assertSetupRequest(
  priorStore: Store | undefined,
  input: SetupInput,
  storedFingerprint: string | undefined,
  requestFingerprint: string,
): Store {
  const store = assertSetupIdentity(priorStore, input)
  // Older local operation rows predate fingerprints; preserve their safe
  // identity-only retry behavior rather than invalidating existing devices.
  if (storedFingerprint && storedFingerprint !== requestFingerprint) {
    throw new Error('مفتاح منع التكرار مستخدم مسبقاً لبيانات إعداد مختلفة؛ استخدم طلب إعداد جديداً إذا كنت تقصد إنشاء إعداد آخر.')
  }
  return store
}

export function normalizeInteger(value: string | number): number {
  return parseIntegerAmount(arabicDigitsToEnglish(String(value)))
}

export async function completeFirstRun(input: SetupInput): Promise<Store> {
  if (input.activity === 'pharmacy' && (input.inventory.length || input.preventNegativeStock === false)) {
    throw new Error('مخزون الصيدلية يتطلب توريداً مرتبطاً بتشغيلة ولا يسمح برصيد سالب')
  }
  const storeName = input.storeName.trim()
  if (storeName.length < 2) throw new Error('يرجى إدخال اسم المحل')

  const openingCash = normalizeInteger(input.openingCash)
  if (openingCash < 0) throw new Error('رصيد الصندوق الافتتاحي لا يمكن أن يكون سالباً')
  if (!input.storeId.trim() || !input.ownerUserId.trim() || !input.idempotencyKey.trim()) {
    throw new Error('تعذر تثبيت هوية المحل وطلب الإعداد؛ أعد فتح الإعداد وحاول مجدداً.')
  }

  const requestFingerprint = await createSetupFingerprint(input)

  // A completed local setup must not trigger another cloud write on a repeated submit.
  const priorOperation = await db.operations
    .where('[storeId+idempotencyKey]')
    .equals(['setup', input.idempotencyKey])
    .first()
  if (priorOperation) {
    const priorStore = assertSetupRequest(
      await db.stores.get(priorOperation.referenceId),
      input,
      priorOperation.setupFingerprint,
      requestFingerprint,
    )
    if (priorStore.onboardingCompleted) return priorStore
  }

  return db.transaction(
    'rw',
    [
      db.stores,
      db.products,
      db.customers,
      db.suppliers,
      db.debts,
      db.cashAccounts,
      db.cashMovements,
      db.operations,
      db.stockMovements,
      db.syncOutbox,
    ],
    async () => {
      const existing = await db.operations
        .where('[storeId+idempotencyKey]')
        .equals(['setup', input.idempotencyKey])
        .first()
      if (existing) {
        return assertSetupRequest(
          await db.stores.get(existing.referenceId),
          input,
          existing.setupFingerprint,
          requestFingerprint,
        )
      }

      const dateKey = input.dateKey ?? adenDateKey()
      const storeId = input.storeId
      const occupiedStoreId = await db.stores.get(storeId)
      if (occupiedStoreId) {
        throw new Error('معرّف المحل مستخدم مسبقاً. لم نغيّر أي بيانات؛ استعد عملية الإعداد الأصلية أو ابدأ طلباً جديداً بمعرّف مستقل.')
      }
      const timestamp = now()
      const store: Store = {
        id: storeId,
        storeId,
        name: storeName,
        activity: input.activity,
        role: 'owner',
        ownerUserId: input.ownerUserId,
        syncStatus: 'pending_link',
        currencyCode: 'YER',
        preventNegativeStock: input.preventNegativeStock ?? true,
        onboardingCompleted: true,
        createdAt: timestamp,
        updatedAt: timestamp,
      }
      await db.stores.put(store)

      for (const item of input.inventory) {
        const name = item.name.trim()
        if (!name) continue
        const quantity = normalizeInteger(item.quantity)
        const costPerUnit = normalizeInteger(item.costPerUnit)
        const retailPrice = normalizeInteger(item.retailPrice ?? 0)
        if (quantity < 0 || costPerUnit < 0 || retailPrice < 0) {
          throw new Error(`بيانات مخزون ${name} غير صحيحة`)
        }
        if (quantity === 0 && costPerUnit > 0) {
          throw new Error(`يرجى إدخال كمية لمخزون ${name}`)
        }
        const stockValue = quantity * costPerUnit
        if (!Number.isSafeInteger(stockValue)) throw new Error(`قيمة مخزون ${name} تتجاوز الحد الحسابي الآمن`)
        const product: Product = {
          id: uuid(),
          storeId,
          name,
          barcode: item.barcode?.trim() || undefined,
          quantity,
          unit: 'piece',
          unitsPerCarton: 1,
          stockValue,
          lastKnownCost: costPerUnit,
          retailPrice,
          wholesalePrice: retailPrice,
          reorderLevel: 0,
          archived: false,
          createdAt: timestamp,
          updatedAt: timestamp,
        }
        await db.products.put(product)
        if (quantity > 0) {
          const movement: StockMovement = {
            id: uuid(),
            storeId,
            dateKey,
            productId: product.id,
            type: 'opening',
            quantityChange: quantity,
            costImpact: stockValue,
            referenceId: product.id,
            note: 'رصيد مخزون افتتاحي عند إعداد المحل',
            createdAt: timestamp,
            updatedAt: timestamp,
          }
          await db.stockMovements.put(movement)
        }
        await enqueueSyncEvent({
          storeId,
          eventType: 'product.created',
          idempotencyKey: `setup:${input.idempotencyKey}:product:${product.id}`,
          payload: { schemaVersion: 1, product, openingMovement: quantity > 0 ? await db.stockMovements.where('productId').equals(product.id).first() : undefined },
        })
      }

      for (const item of input.customerDebts) {
        const name = item.name.trim()
        if (!name) continue
        const amount = normalizeInteger(item.amount)
        if (amount <= 0) throw new Error(`دين العميل ${name} يجب أن يكون موجباً`)
        const customer: Customer = {
          id: uuid(),
          storeId,
          name,
          phone: item.phone?.trim() || undefined,
          creditLimit: 0,
          balance: amount,
          createdAt: timestamp,
          updatedAt: timestamp,
        }
        await db.customers.put(customer)
        const debt: Debt = {
          id: uuid(),
          storeId,
          partyType: 'customer',
          partyId: customer.id,
          referenceId: storeId,
          originalAmount: amount,
          remainingAmount: amount,
          dateKey,
          settled: false,
          createdAt: timestamp,
          updatedAt: timestamp,
        }
        await db.debts.put(debt)
        await enqueueSyncEvent({
          storeId,
          eventType: 'customer.created',
          idempotencyKey: `setup:${input.idempotencyKey}:customer:${customer.id}`,
          payload: { schemaVersion: 1, customer },
        })
        await enqueueSyncEvent({
          storeId,
          eventType: 'debt.opening_created',
          idempotencyKey: `setup:${input.idempotencyKey}:customer-debt:${debt.id}`,
          payload: { schemaVersion: 1, party: customer, debt },
        })
      }

      for (const item of input.supplierDebts) {
        const name = item.name.trim()
        if (!name) continue
        const amount = normalizeInteger(item.amount)
        if (amount <= 0) throw new Error(`دين المورد ${name} يجب أن يكون موجباً`)
        const supplier: Supplier = {
          id: uuid(),
          storeId,
          name,
          phone: item.phone?.trim() || undefined,
          balance: amount,
          createdAt: timestamp,
          updatedAt: timestamp,
        }
        await db.suppliers.put(supplier)
        const debt: Debt = {
          id: uuid(),
          storeId,
          partyType: 'supplier',
          partyId: supplier.id,
          referenceId: storeId,
          originalAmount: amount,
          remainingAmount: amount,
          dateKey,
          settled: false,
          createdAt: timestamp,
          updatedAt: timestamp,
        }
        await db.debts.put(debt)
        await enqueueSyncEvent({
          storeId,
          eventType: 'supplier.created',
          idempotencyKey: `setup:${input.idempotencyKey}:supplier:${supplier.id}`,
          payload: { schemaVersion: 1, supplier },
        })
        await enqueueSyncEvent({
          storeId,
          eventType: 'debt.opening_created',
          idempotencyKey: `setup:${input.idempotencyKey}:supplier-debt:${debt.id}`,
          payload: { schemaVersion: 1, party: supplier, debt },
        })
      }

      const cash: CashAccount = {
        id: uuid(),
        storeId,
        balance: openingCash,
        openingBalance: openingCash,
        openedDateKey: dateKey,
        createdAt: timestamp,
        updatedAt: timestamp,
      }
      await db.cashAccounts.put(cash)

      let openingCashMovement: CashMovement | undefined
      if (openingCash > 0) {
        openingCashMovement = {
          id: uuid(),
          storeId,
          dateKey,
          type: 'opening',
          amount: openingCash,
          direction: 'in',
          referenceId: cash.id,
          description: 'رصيد افتتاحي',
          createdAt: timestamp,
          updatedAt: timestamp,
        }
        await db.cashMovements.put(openingCashMovement)
      }
      await enqueueSyncEvent({
        storeId,
        eventType: 'cash.opening_created',
        idempotencyKey: `setup:${input.idempotencyKey}:cash-opening`,
        payload: { schemaVersion: 1, account: cash, movement: openingCashMovement },
      })

      const operation: OperationLog = {
        id: uuid(),
        storeId: 'setup',
        dateKey,
        operation: 'opening',
        idempotencyKey: input.idempotencyKey,
        setupFingerprint: requestFingerprint,
        referenceId: storeId,
        createdAt: timestamp,
        updatedAt: timestamp,
      }
      await db.operations.put(operation)
      return store
    },
  )
}
