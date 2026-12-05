import { db } from '../data/db'
import { adenDateKey } from './ledger'
import { proportionalAllocation } from './money'
import type {
  BaseRecord,
  CashAccount,
  CashMovement,
  Debt,
  Expense,
  EntityId,
  OperationLog,
  Purchase,
  PurchaseLine,
  Sale,
  SaleLine,
} from './types'

export interface SaleInput {
  storeId: EntityId
  customerId?: EntityId
  lines: Omit<SaleLine, 'lineTotal' | 'cost' | 'costKnown'>[]
  discount?: number
  cashPaid: number
  creditPaid: number
  idempotencyKey: string
  dateKey?: string
}

export interface PurchaseInput {
  storeId: EntityId
  supplierId?: EntityId
  lines: PurchaseLine[]
  cashPaid: number
  creditPaid: number
  idempotencyKey: string
  dateKey?: string
}

export interface PaymentInput {
  storeId: EntityId
  partyType: 'customer' | 'supplier'
  partyId: EntityId
  amount: number
  idempotencyKey: string
  dateKey?: string
  allowNegativeCash?: boolean
}

export interface ExpenseInput {
  storeId: EntityId
  amount: number
  category: string
  note?: string
  idempotencyKey: string
  dateKey?: string
  allowNegativeCash?: boolean
}

export interface OpeningInput {
  storeId: EntityId
  openingBalance: number
  dateKey?: string
  idempotencyKey: string
}

const uuid = () => crypto.randomUUID()

function base(storeId: EntityId): Pick<BaseRecord, 'id' | 'storeId' | 'createdAt' | 'updatedAt'> {
  const now = new Date().toISOString()
  return { id: uuid(), storeId, createdAt: now, updatedAt: now }
}

async function getOrCreateCash(storeId: EntityId, dateKey: string): Promise<CashAccount> {
  const existing = await db.cashAccounts.where('storeId').equals(storeId).first()
  if (existing) return existing
  const cash: CashAccount = {
    ...base(storeId),
    balance: 0,
    openingBalance: 0,
    openedDateKey: dateKey,
  }
  await db.cashAccounts.put(cash)
  return cash
}

export async function openCash(input: OpeningInput): Promise<CashAccount> {
  return db.transaction('rw', [db.cashAccounts, db.cashMovements, db.operations], async () => {
    const dateKey = input.dateKey ?? adenDateKey()
    const existingOperation = await db.operations
      .where('[storeId+idempotencyKey]')
      .equals([input.storeId, input.idempotencyKey])
      .first()
    if (existingOperation) {
      const account = await db.cashAccounts.where('storeId').equals(input.storeId).first()
      if (!account) throw new Error('تعذر استعادة رصيد الصندوق')
      return account
    }
    let account = await getOrCreateCash(input.storeId, dateKey)
    account = { ...account, balance: input.openingBalance, openingBalance: input.openingBalance, openedDateKey: dateKey, updatedAt: new Date().toISOString() }
    await db.cashAccounts.put(account)
    const movement: CashMovement = {
      ...base(input.storeId),
      dateKey,
      type: 'opening',
      amount: input.openingBalance,
      direction: 'in',
      referenceId: account.id,
      description: 'رصيد افتتاحي',
    }
    await db.cashMovements.put(movement)
    const log: OperationLog = {
      ...base(input.storeId),
      dateKey,
      operation: 'expense',
      idempotencyKey: input.idempotencyKey,
      referenceId: account.id,
    }
    await db.operations.put(log)
    return account
  })
}

function roundDivision(numerator: number, denominator: number): number {
  if (denominator === 0) return 0
  return Math.round(numerator / denominator)
}

export async function createSale(input: SaleInput): Promise<Sale> {
  if (input.lines.length === 0) throw new Error('يجب إضافة صنف واحد على الأقل')
  if (input.cashPaid < 0 || input.creditPaid < 0) throw new Error('قيمة الدفع لا يمكن أن تكون سالبة')

  return db.transaction('rw', [db.operations, db.products, db.stores, db.sales, db.customers, db.debts, db.cashAccounts, db.cashMovements], async () => {
    const existingOperation = await db.operations
      .where('[storeId+idempotencyKey]')
      .equals([input.storeId, input.idempotencyKey])
      .first()
    if (existingOperation) {
      const existing = await db.sales.get(existingOperation.referenceId)
      if (!existing) throw new Error('تعذر استعادة عملية البيع')
      return existing
    }

    const dateKey = input.dateKey ?? adenDateKey()
    const store = await db.stores.get(input.storeId)
    if (!store) throw new Error('المحل غير موجود')

    if (input.customerId) {
      const customer = await db.customers.get(input.customerId)
      if (!customer) throw new Error('العميل غير موجود')
      if (customer.storeId !== input.storeId) throw new Error('العميل لا ينتمي لهذا المحل')
    }

    const grossLines = await Promise.all(input.lines.map(async (line) => {
      const product = await db.products.get(line.productId)
      if (!product) throw new Error('صنف غير موجود')
      if (product.storeId !== input.storeId) throw new Error('الصنف لا ينتمي لهذا المحل')
      return { line, product }
    }))
    const subtotal = grossLines.reduce((sum, entry) => sum + entry.line.unitPrice * entry.line.quantity, 0)
    const discount = input.discount ?? 0
    if (!Number.isSafeInteger(discount) || discount < 0 || discount > subtotal) throw new Error('الخصم غير صحيح')
    const total = subtotal - discount
    if (input.cashPaid + input.creditPaid !== total) throw new Error('يجب توزيع قيمة الفاتورة بالكامل على النقد والآجل')
    if (input.creditPaid > 0 && !input.customerId) throw new Error('البيع الآجل يحتاج إلى عميل')

    const allocations = proportionalAllocation(discount, grossLines.map((entry) => entry.line.unitPrice * entry.line.quantity))
    const saleLines: SaleLine[] = []

    for (let index = 0; index < grossLines.length; index += 1) {
      const { line, product } = grossLines[index]
      if (!Number.isSafeInteger(line.quantity) || line.quantity <= 0) throw new Error('كمية البيع يجب أن تكون عدداً صحيحاً موجباً')
      const resultingQuantity = product.quantity - line.quantity
      if (store.preventNegativeStock && resultingQuantity < 0) throw new Error(`لا يمكن بيع ${product.name} بكمية تتجاوز المخزون`)

      let cost: number
      let costKnown: boolean
      if (product.quantity > 0) {
        const knownQuantity = Math.min(product.quantity, line.quantity)
        const knownCost = roundDivision(product.stockValue * knownQuantity, product.quantity)
        const excessQuantity = line.quantity - knownQuantity
        const excessCost = excessQuantity * product.lastKnownCost
        cost = knownCost + excessCost
        costKnown = excessQuantity === 0 || product.lastKnownCost >= 0
        product.stockValue = Math.max(0, product.stockValue - knownCost)
      } else {
        cost = line.quantity * product.lastKnownCost
        costKnown = product.lastKnownCost > 0
      }
      product.quantity = resultingQuantity
      if (product.quantity === 0) product.stockValue = 0
      product.updatedAt = new Date().toISOString()
      await db.products.put(product)

      const gross = line.unitPrice * line.quantity
      const lineDiscount = allocations[index]
      saleLines.push({
        productId: line.productId,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        lineTotal: gross - lineDiscount,
        cost,
        costKnown,
      })
    }

    const sale: Sale = {
      ...base(input.storeId),
      dateKey,
      customerId: input.customerId,
      lines: saleLines,
      subtotal,
      discount,
      total,
      cashPaid: input.cashPaid,
      creditPaid: input.creditPaid,
      status: 'confirmed',
      idempotencyKey: input.idempotencyKey,
    }
    await db.sales.put(sale)

    if (input.cashPaid > 0) {
      const cash = await getOrCreateCash(input.storeId, dateKey)
      cash.balance += input.cashPaid
      cash.updatedAt = new Date().toISOString()
      await db.cashAccounts.put(cash)
      await db.cashMovements.put({
        ...base(input.storeId),
        dateKey,
        type: 'sale',
        amount: input.cashPaid,
        direction: 'in',
        referenceId: sale.id,
        description: 'دخل بيع نقدي',
      })
    }

    if (input.creditPaid > 0 && input.customerId) {
      const customer = await db.customers.get(input.customerId)
      if (!customer) throw new Error('العميل غير موجود')
      if (customer.creditLimit > 0 && customer.balance + input.creditPaid > customer.creditLimit) {
        throw new Error('تجاوز حد الدين للعميل')
      }
      const debt: Debt = {
        ...base(input.storeId),
        partyType: 'customer',
        partyId: customer.id,
        referenceId: sale.id,
        originalAmount: input.creditPaid,
        remainingAmount: input.creditPaid,
        dateKey,
        settled: false,
      }
      await db.debts.put(debt)
      customer.balance += input.creditPaid
      customer.updatedAt = new Date().toISOString()
      await db.customers.put(customer)
    }

    await db.operations.put({
      ...base(input.storeId),
      dateKey,
      operation: 'sale',
      idempotencyKey: input.idempotencyKey,
      referenceId: sale.id,
    })
    return sale
  })
}

export async function createPurchase(input: PurchaseInput): Promise<Purchase> {
  if (input.lines.length === 0) throw new Error('يجب إضافة صنف واحد على الأقل')
  if (input.cashPaid < 0 || input.creditPaid < 0) throw new Error('قيمة الدفع لا يمكن أن تكون سالبة')

  return db.transaction('rw', [db.operations, db.products, db.stores, db.purchases, db.suppliers, db.debts, db.cashAccounts, db.cashMovements], async () => {
    const existingOperation = await db.operations
      .where('[storeId+idempotencyKey]')
      .equals([input.storeId, input.idempotencyKey])
      .first()
    if (existingOperation) {
      const existing = await db.purchases.get(existingOperation.referenceId)
      if (!existing) throw new Error('تعذر استعادة عملية الشراء')
      return existing
    }

    const dateKey = input.dateKey ?? adenDateKey()
    const total = input.lines.reduce((sum, line) => sum + line.lineTotal, 0)
    if (input.cashPaid + input.creditPaid !== total) throw new Error('يجب توزيع قيمة فاتورة الشراء بالكامل')
    if (input.creditPaid > 0 && !input.supplierId) throw new Error('الشراء الآجل يحتاج إلى مورد')

    for (const line of input.lines) {
      if (!Number.isSafeInteger(line.quantity) || line.quantity <= 0) throw new Error('كمية الشراء يجب أن تكون عدداً صحيحاً موجباً')
      if (!Number.isSafeInteger(line.unitCost) || line.unitCost < 0) throw new Error('تكلفة الشراء غير صحيحة')
      if (line.lineTotal !== line.quantity * line.unitCost) throw new Error('إجمالي سطر الشراء غير صحيح')

      const product = await db.products.get(line.productId)
      if (!product) throw new Error('صنف غير موجود')
      if (product.storeId !== input.storeId) throw new Error('الصنف لا ينتمي لهذا المحل')

      if (product.quantity < 0) {
        const coveredQuantity = Math.min(line.quantity, -product.quantity)
        product.quantity += line.quantity
        product.stockValue = product.quantity > 0 ? (product.quantity - coveredQuantity) * line.unitCost : 0
      } else {
        product.stockValue += line.lineTotal
        product.quantity += line.quantity
      }
      product.lastKnownCost = line.unitCost
      product.updatedAt = new Date().toISOString()
      await db.products.put(product)
    }

    const purchase: Purchase = {
      ...base(input.storeId),
      dateKey,
      supplierId: input.supplierId,
      lines: input.lines,
      total,
      cashPaid: input.cashPaid,
      creditPaid: input.creditPaid,
      status: 'confirmed',
      idempotencyKey: input.idempotencyKey,
    }
    await db.purchases.put(purchase)

    if (input.cashPaid > 0) {
      const cash = await getOrCreateCash(input.storeId, dateKey)
      if (cash.balance - input.cashPaid < 0) throw new Error('لا يمكن أن يصبح الصندوق سالباً دون تأكيد صريح')
      cash.balance -= input.cashPaid
      cash.updatedAt = new Date().toISOString()
      await db.cashAccounts.put(cash)
      await db.cashMovements.put({
        ...base(input.storeId),
        dateKey,
        type: 'purchase',
        amount: input.cashPaid,
        direction: 'out',
        referenceId: purchase.id,
        description: 'دفعة شراء نقدية',
      })
    }

    if (input.creditPaid > 0 && input.supplierId) {
      const supplier = await db.suppliers.get(input.supplierId)
      if (!supplier) throw new Error('المورد غير موجود')
      const debt: Debt = {
        ...base(input.storeId),
        partyType: 'supplier',
        partyId: supplier.id,
        referenceId: purchase.id,
        originalAmount: input.creditPaid,
        remainingAmount: input.creditPaid,
        dateKey,
        settled: false,
      }
      await db.debts.put(debt)
      supplier.balance += input.creditPaid
      supplier.updatedAt = new Date().toISOString()
      await db.suppliers.put(supplier)
    }

    await db.operations.put({
      ...base(input.storeId),
      dateKey,
      operation: 'purchase',
      idempotencyKey: input.idempotencyKey,
      referenceId: purchase.id,
    })
    return purchase
  })
}

export async function createExpense(input: ExpenseInput): Promise<Expense> {
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0) throw new Error('المبلغ المصروف يجب أن يكون عدداً موجباً')
  return db.transaction('rw', [db.operations, db.expenses, db.cashAccounts, db.cashMovements], async () => {
    const existingOperation = await db.operations
      .where('[storeId+idempotencyKey]')
      .equals([input.storeId, input.idempotencyKey])
      .first()
    if (existingOperation) {
      const existing = await db.expenses.get(existingOperation.referenceId)
      if (!existing) throw new Error('تعذر استعادة المصروف')
      return existing
    }
    const dateKey = input.dateKey ?? adenDateKey()
    const cash = await getOrCreateCash(input.storeId, dateKey)
    if (cash.balance - input.amount < 0 && !input.allowNegativeCash) throw new Error('لا يمكن أن يصبح الصندوق سالباً دون تأكيد صريح')
    cash.balance -= input.amount
    cash.updatedAt = new Date().toISOString()
    await db.cashAccounts.put(cash)
    const expense: Expense = {
      ...base(input.storeId),
      dateKey,
      amount: input.amount,
      category: input.category,
      note: input.note,
    }
    await db.expenses.put(expense)
    await db.cashMovements.put({
      ...base(input.storeId),
      dateKey,
      type: 'expense',
      amount: input.amount,
      direction: 'out',
      referenceId: expense.id,
      description: input.category,
    })
    await db.operations.put({
      ...base(input.storeId),
      dateKey,
      operation: 'expense',
      idempotencyKey: input.idempotencyKey,
      referenceId: expense.id,
    })
    return expense
  })
}

export async function createPayment(input: PaymentInput): Promise<void> {
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0) throw new Error('مبلغ التسديد يجب أن يكون عدداً موجباً')
  return db.transaction('rw', [db.operations, db.debts, db.customers, db.suppliers, db.cashAccounts, db.cashMovements], async () => {
    const existingOperation = await db.operations
      .where('[storeId+idempotencyKey]')
      .equals([input.storeId, input.idempotencyKey])
      .first()
    if (existingOperation) return

    const dateKey = input.dateKey ?? adenDateKey()
    let remaining = input.amount
    const debts = await db.debts
      .where('storeId')
      .equals(input.storeId)
      .filter((debt) => debt.partyType === input.partyType && debt.partyId === input.partyId && !debt.settled)
      .sortBy('dateKey')

    for (const debt of debts) {
      if (remaining === 0) break
      const applied = Math.min(debt.remainingAmount, remaining)
      debt.remainingAmount -= applied
      debt.settled = debt.remainingAmount === 0
      debt.updatedAt = new Date().toISOString()
      remaining -= applied
      await db.debts.put(debt)
    }

    if (input.partyType === 'customer') {
      const customer = await db.customers.get(input.partyId)
      if (!customer) throw new Error('العميل غير موجود')
      const paidToOldDebts = input.amount - remaining
      customer.balance = Math.max(0, customer.balance - paidToOldDebts)
      customer.updatedAt = new Date().toISOString()
      await db.customers.put(customer)
    } else {
      const supplier = await db.suppliers.get(input.partyId)
      if (!supplier) throw new Error('المورد غير موجود')
      const paidToOldDebts = input.amount - remaining
      supplier.balance = Math.max(0, supplier.balance - paidToOldDebts)
      supplier.updatedAt = new Date().toISOString()
      await db.suppliers.put(supplier)
    }

    const cash = await getOrCreateCash(input.storeId, dateKey)
    if (input.partyType === 'customer') {
      cash.balance += input.amount
      await db.cashMovements.put({
        ...base(input.storeId),
        dateKey,
        type: 'customer_payment',
        amount: input.amount,
        direction: 'in',
        referenceId: input.partyId,
        description: 'تسديد دين عميل',
      })
    } else {
      if (cash.balance - input.amount < 0 && !input.allowNegativeCash) throw new Error('لا يمكن أن يصبح الصندوق سالباً دون تأكيد صريح')
      cash.balance -= input.amount
      await db.cashMovements.put({
        ...base(input.storeId),
        dateKey,
        type: 'supplier_payment',
        amount: input.amount,
        direction: 'out',
        referenceId: input.partyId,
        description: 'تسديد دين مورد',
      })
    }
    cash.updatedAt = new Date().toISOString()
    await db.cashAccounts.put(cash)
    await db.operations.put({
      ...base(input.storeId),
      dateKey,
      operation: input.partyType === 'customer' ? 'customer_payment' : 'supplier_payment',
      idempotencyKey: input.idempotencyKey,
      referenceId: input.partyId,
    })
  })
}

export async function getStoreProfitSnapshot(storeId: EntityId, dateKey?: string) {
  const sales = await db.sales.where('storeId').equals(storeId).toArray()
  const expenses = await db.expenses.where('storeId').equals(storeId).toArray()
  const selectedSales = dateKey ? sales.filter((sale) => sale.dateKey === dateKey) : sales
  const selectedExpenses = dateKey ? expenses.filter((expense) => expense.dateKey === dateKey) : expenses
  const grossSales = selectedSales.reduce((sum, sale) => sum + sale.total, 0)
  const cost = selectedSales.flatMap((sale) => sale.lines).reduce((sum, line) => sum + line.cost, 0)
  const expenseTotal = selectedExpenses.reduce((sum, item) => sum + item.amount, 0)
  const cash = await db.cashAccounts.where('storeId').equals(storeId).first()
  const debt = await db.debts
    .where('storeId')
    .equals(storeId)
    .filter((item) => item.partyType === 'customer' && !item.settled)
    .toArray()
  return {
    sales: grossSales,
    cost,
    expense: expenseTotal,
    profit: grossSales - cost - expenseTotal,
    cash: cash?.balance ?? 0,
    customerDebt: debt.reduce((sum, item) => sum + item.remainingAmount, 0),
  }
}
