import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../data/db'
import { createPayTerm, postEmployeeMovement, reverseEmployeeMovement } from './employeeLedger'

const timestamp = '2026-12-10T00:00:00.000Z'

beforeEach(async () => {
  await db.delete()
  await db.open()
  await db.employees.put({
    id: 'employee-1',
    storeId: 'store-1',
    fullName: 'موظف اختبار',
    status: 'active',
    createdAt: timestamp,
    updatedAt: timestamp,
  })
})

describe('التحقق من تاريخ اتفاق الأجر', () => {
  it('يقبل تاريخاً صحيحاً بصيغة YYYY-MM-DD', async () => {
    const term = await createPayTerm({
      storeId: 'store-1',
      employeeId: 'employee-1',
      frequency: 'weekly',
      amountYer: 12000,
      workUnit: 'day',
      standardUnitsPerPeriod: 6,
      effectiveFrom: '2026-12-01',
    })

    expect(term.effectiveFrom).toBe('2026-12-01')
  })

  it('يرفض التاريخ الذي لا يطابق الصيغة المطلوبة', async () => {
    await expect(createPayTerm({
      storeId: 'store-1',
      employeeId: 'employee-1',
      frequency: 'weekly',
      amountYer: 12000,
      workUnit: 'day',
      standardUnitsPerPeriod: 6,
      effectiveFrom: '2026/12/01',
    })).rejects.toThrow('حدد تاريخ بدء سريان الاتفاق.')
  })
})


describe('مفاتيح حركات الموظفين', () => {
  const base = {
    storeId: 'store-1',
    employeeId: 'employee-1',
    dateKey: '2026-12-10',
    description: 'دفعة راتب',
    amountYer: 1000,
    movementType: 'payment' as const,
  }

  beforeEach(async () => {
    await postEmployeeMovement({
      ...base,
      movementType: 'bonus_accrual',
      amountYer: 10000,
      description: 'استحقاق اختبار',
    })
  })

  it('يسمح بحركتين متطابقتين إذا كانتا عمليتين مستقلتين', async () => {
    const first = await postEmployeeMovement(base)
    const second = await postEmployeeMovement(base)

    expect(first.id).not.toBe(second.id)
    expect(first.idempotencyKey).not.toBe(second.idempotencyKey)
    expect(await db.employeeLedgerEntries.where('movementType').equals('payment').count()).toBe(2)
  })

  it('يعيد نفس الحركة عند إعادة المفتاح والحمولة نفسيهما', async () => {
    const first = await postEmployeeMovement({ ...base, idempotencyKey: 'payment-intent-1' })
    const replay = await postEmployeeMovement({ ...base, idempotencyKey: 'payment-intent-1' })

    expect(replay.id).toBe(first.id)
    expect(await db.employeeLedgerEntries.where('movementType').equals('payment').count()).toBe(1)
  })

  it('يرفض إعادة استخدام المفتاح نفسه مع مبلغ مختلف', async () => {
    await postEmployeeMovement({ ...base, idempotencyKey: 'payment-intent-2' })

    await expect(postEmployeeMovement({
      ...base,
      amountYer: 2000,
      idempotencyKey: 'payment-intent-2',
    })).rejects.toThrow('مفتاح الحركة مستخدم لبيانات مختلفة.')
  })
})


describe('إعادة محاولة عكس حركة الموظف', () => {
  it('يعيد نفس حركة العكس عند تكرار الطلب بالسبب نفسه', async () => {
    const original = await postEmployeeMovement({
      storeId: 'store-1',
      employeeId: 'employee-1',
      movementType: 'bonus_accrual',
      amountYer: 5000,
      dateKey: '2026-12-10',
      description: 'مكافأة اختبار',
      idempotencyKey: 'bonus-original-1',
    })

    const first = await reverseEmployeeMovement('store-1', 'employee-1', original.id, 'تصحيح إدخال')
    const retry = await reverseEmployeeMovement('store-1', 'employee-1', original.id, 'تصحيح إدخال')

    expect(retry.id).toBe(first.id)
    expect(await db.employeeLedgerEntries.where('reversalOfId').equals(original.id).count()).toBe(1)
  })

  it('يرفض تغيير سبب العكس عند إعادة الطلب', async () => {
    const original = await postEmployeeMovement({
      storeId: 'store-1',
      employeeId: 'employee-1',
      movementType: 'bonus_accrual',
      amountYer: 5000,
      dateKey: '2026-12-10',
      description: 'مكافأة اختبار',
      idempotencyKey: 'bonus-original-2',
    })

    await reverseEmployeeMovement('store-1', 'employee-1', original.id, 'تصحيح إدخال')

    await expect(reverseEmployeeMovement(
      'store-1',
      'employee-1',
      original.id,
      'سبب مختلف',
    )).rejects.toThrow('سبق عكس هذه الحركة بسبب مختلف؛ لا يمكن تغيير سبب العكس.')
  })
})
