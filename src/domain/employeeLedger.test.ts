import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../data/db'
import { createPayTerm } from './employeeLedger'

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
