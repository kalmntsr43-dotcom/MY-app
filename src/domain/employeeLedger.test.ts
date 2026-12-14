import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '../data/db'
import type { EmployeeLedgerEntry } from './types'
import { approveWork, calculateEmployeeWage, calculatePeriodPayrollExpense, closePayTerm, createPayTerm, getEmployeeBalance, postEmployeeMovement, recordWork, reverseEmployeeMovement, summarizeEmployeeLedger } from './employeeLedger'

const timestamp = '2026-12-10T00:00:00.000Z'

beforeEach(async () => {
  await db.delete()
  await db.open()
  await db.cashAccounts.put({ id: 'cash-1', storeId: 'store-1', balance: 5000, openingBalance: 5000, openedDateKey: '2026-12-10', createdAt: timestamp, updatedAt: timestamp })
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


describe('إغلاق اتفاق الأجر', () => {
  async function createDailyTerm() {
    return createPayTerm({
      storeId: 'store-1',
      employeeId: 'employee-1',
      frequency: 'daily',
      amountYer: 2500,
      workUnit: 'day',
      standardUnitsPerPeriod: 1,
      effectiveFrom: '2026-12-01',
    })
  }

  it('يرفض إغلاق الاتفاق قبل تاريخ عمل مسجل ويحافظ على الاتفاق دون تعديل', async () => {
    const term = await createDailyTerm()
    await recordWork({
      storeId: 'store-1',
      employeeId: 'employee-1',
      payTermId: term.id,
      workDate: '2026-12-09',
      workUnit: 'day',
      quantity: 1,
    })

    await expect(closePayTerm('store-1', term.id, '2026-12-08'))
      .rejects.toThrow('يوجد عمل مسجل بعد تاريخ نهاية الاتفاق؛ صحح سجلات العمل أولاً.')
    expect((await db.employeePayTerms.get(term.id))?.effectiveTo).toBeUndefined()
  })

  it('يرفض تاريخاً تقويمياً غير موجود قبل تعديل الاتفاق', async () => {
    const term = await createDailyTerm()

    await expect(closePayTerm('store-1', term.id, '2026-02-30'))
      .rejects.toThrow('تاريخ نهاية الاتفاق غير صالح.')
    expect((await db.employeePayTerms.get(term.id))?.effectiveTo).toBeUndefined()
  })

  it('يسمح بالإغلاق في آخر يوم عمل مسجل', async () => {
    const term = await createDailyTerm()
    await recordWork({
      storeId: 'store-1',
      employeeId: 'employee-1',
      payTermId: term.id,
      workDate: '2026-12-09',
      workUnit: 'day',
      quantity: 1,
    })

    await closePayTerm('store-1', term.id, '2026-12-09')
    expect((await db.employeePayTerms.get(term.id))?.effectiveTo).toBe('2026-12-09')
  })
})

describe('period payroll expense', () => {
  const row = (id: string, movementType: EmployeeLedgerEntry['movementType'], amountYer: number, payableDelta: number, extra: Partial<EmployeeLedgerEntry> = {}): EmployeeLedgerEntry => ({
    id, movementType, amountYer, payableDelta, advanceBalanceDelta: 0, storeId: 'store-1', employeeId: 'employee-1', dateKey: '2026-12-10', createdAt: timestamp, updatedAt: timestamp, description: 'test', idempotencyKey: id, ...extra,
  })
  it('counts accruals and deductions without double-counting cash payments or advances', () => {
    const rows = [row('w', 'wage_accrual', 20000, 20000), row('b', 'bonus_accrual', 5000, 5000), row('d', 'deduction', 2000, -2000), row('p', 'payment', 10000, -10000), row('a', 'advance_issued', 3000, 0, { advanceBalanceDelta: 3000 }), row('other', 'wage_accrual', 99999, 99999, { storeId: 'store-2' })]
    expect(calculatePeriodPayrollExpense(rows, 'store-1', '2026-12-10', '2026-12-10')).toBe(23000)
  })
  it('recognizes reversal of a prior period accrual on the reversal date', () => {
    const rows = [row('original', 'bonus_accrual', 5000, 5000, { dateKey: '2026-12-09' }), row('reverse', 'reversal', 5000, -5000, { reversalOfId: 'original' })]
    expect(calculatePeriodPayrollExpense(rows, 'store-1', '2026-12-10', '2026-12-10')).toBe(-5000)
    expect(calculatePeriodPayrollExpense(rows, 'store-1', '2026-12-09', '2026-12-10')).toBe(0)
    expect(() => calculatePeriodPayrollExpense([rows[1]], 'store-1', '2026-12-10', '2026-12-10')).toThrow()
  })
})

describe('local employee cash integration', () => {
  const base = { storeId: 'store-1', employeeId: 'employee-1', dateKey: '2026-12-10', description: 'test' }
  it('posts cash once, reverses once, and does not charge accruals', async () => {
    await postEmployeeMovement({...base, movementType: 'bonus_accrual', amountYer: 9000})
    expect((await db.cashAccounts.get('cash-1'))?.balance).toBe(5000)
    const input = {...base, movementType: 'payment' as const, amountYer: 2000, idempotencyKey: 'cash-pay'}
    const payment = await postEmployeeMovement(input)
    await postEmployeeMovement(input)
    expect((await db.cashAccounts.get('cash-1'))?.balance).toBe(3000)
    await reverseEmployeeMovement('store-1','employee-1',payment.id,'test')
    await reverseEmployeeMovement('store-1','employee-1',payment.id,'test')
    expect((await db.cashAccounts.get('cash-1'))?.balance).toBe(5000)
    expect(await db.cashMovements.count()).toBe(2)
  })
  it('rejects insufficient cash without saving a ledger entry', async () => {
    await expect(postEmployeeMovement({...base, movementType:'advance_issued', amountYer:6000})).rejects.toThrow('المبلغ أكبر من الموجود في الصندوق.')
    expect(await db.employeeLedgerEntries.count()).toBe(0)
    expect(await db.cashMovements.count()).toBe(0)
    expect((await db.cashAccounts.get('cash-1'))?.balance).toBe(5000)
  })
  it('returns cash when an advance is repaid', async () => {
    await postEmployeeMovement({...base, movementType:'advance_issued', amountYer:2000})
    await postEmployeeMovement({...base, movementType:'advance_repayment', amountYer:1000})
    expect((await db.cashAccounts.get('cash-1'))?.balance).toBe(4000)
  })
})

it('rounds large proportional wages exactly without intermediate floating point loss', () => {
  expect(calculateEmployeeWage({frequency:'weekly',amountYer:Number.MAX_SAFE_INTEGER,standardUnitsPerPeriod:5},2)).toBe(3602879701896396)
  expect(() => calculateEmployeeWage({frequency:'daily',amountYer:Number.MAX_SAFE_INTEGER,standardUnitsPerPeriod:1},2)).toThrow('النطاق الآمن')
})

it('blocks employee cash postings into a previously closed ledger prefix', async () => {
  await postEmployeeMovement({storeId:'store-1',employeeId:'employee-1',movementType:'bonus_accrual',amountYer:1000,dateKey:'2026-12-07',description:'bonus'})
  await db.dayCloses.put({id:'closed',storeId:'store-1',dateKey:'2026-12-09',createdAt:timestamp,updatedAt:timestamp,expectedCash:5000,actualCash:5000,difference:0,idempotencyKey:'closed'})
  await expect(postEmployeeMovement({storeId:'store-1',employeeId:'employee-1',movementType:'payment',amountYer:500,dateKey:'2026-12-08',description:'pay'})).rejects.toThrow('تم إقفال هذا اليوم')
  expect(await db.employeeLedgerEntries.count()).toBe(1)
  expect(await db.cashMovements.count()).toBe(0)
  expect((await db.cashAccounts.get('cash-1'))?.balance).toBe(5000)
})

describe('FIN03 payroll posting and arithmetic integrity', () => {
  const scope = {storeId:'store-1',employeeId:'employee-1'}
  const bonus = {...scope,movementType:'bonus_accrual' as const,amountYer:1000,dateKey:'2026-12-10',description:'bonus'}
  const termInput = {...scope,frequency:'weekly' as const,amountYer:1,workUnit:'day' as const,standardUnitsPerPeriod:3,effectiveFrom:'2026-12-01'}
  const close = (dateKey:string) => db.dayCloses.put({id:'fin03-close',storeId:scope.storeId,dateKey,createdAt:timestamp,updatedAt:timestamp,expectedCash:5000,actualCash:5000,difference:0,idempotencyKey:'fin03-close'})
  const row = (id:string,amountYer:number,extra:Partial<EmployeeLedgerEntry>={}):EmployeeLedgerEntry => ({...scope,id,movementType:'bonus_accrual',amountYer,payableDelta:amountYer,advanceBalanceDelta:0,dateKey:'2026-12-10',description:'fixture',idempotencyKey:id,createdAt:timestamp,updatedAt:timestamp,...extra})

  it('rejects a zero-rounded accrual without inventing a minimum wage, but approves a valid rounded wage',async()=>{
    const term=await createPayTerm(termInput)
    const work=await recordWork({...scope,payTermId:term.id,workDate:'2026-12-10',workUnit:'day',quantity:1})
    await expect(approveWork(scope.storeId,work.id)).rejects.toThrow('نتيجة احتساب الأجر غير صالحة')
    expect((await db.employeeWorkEntries.get(work.id))?.status).toBe('draft')
    expect(await db.employeeLedgerEntries.count()).toBe(0)
    const valid=await recordWork({...scope,payTermId:term.id,workDate:'2026-12-10',workUnit:'day',quantity:2})
    expect((await approveWork(scope.storeId,valid.id)).amountYer).toBe(1)
  })

  it('rejects new non-cash payroll postings and draft approval into a closed ledger prefix while preserving completed replay',async()=>{
    const original=await postEmployeeMovement({...bonus,idempotencyKey:'fin03-bonus-original'})
    const term=await createPayTerm({...termInput,amountYer:3000})
    const work=await recordWork({...scope,payTermId:term.id,workDate:'2026-12-09',workUnit:'day',quantity:1})
    await close('2026-12-10')
    await expect(postEmployeeMovement({...bonus,idempotencyKey:'fin03-bonus-new'})).rejects.toThrow('تم إقفال هذا اليوم')
    await expect(postEmployeeMovement({...bonus,movementType:'deduction',amountYer:100,idempotencyKey:'fin03-deduction-new'})).rejects.toThrow('تم إقفال هذا اليوم')
    await expect(approveWork(scope.storeId,work.id)).rejects.toThrow('تم إقفال هذا اليوم')
    expect((await db.employeeWorkEntries.get(work.id))?.status).toBe('draft')
    expect((await postEmployeeMovement({...bonus,idempotencyKey:'fin03-bonus-original'})).id).toBe(original.id)
    expect(await db.employeeLedgerEntries.count()).toBe(1)
    expect((await getEmployeeBalance(scope.storeId,scope.employeeId)).payable).toBe(1000)
    expect((await db.cashAccounts.get('cash-1'))?.balance).toBe(5000)
    expect(await db.cashMovements.count()).toBe(0)
  })

  it('posts correction on the Aden calendar and preserves the original closed-period amount',async()=>{
    const original=await postEmployeeMovement(bonus)
    await close('2026-12-10')
    vi.setSystemTime(new Date('2026-12-14T21:30:00Z'))
    try {
      const reversal=await reverseEmployeeMovement(scope.storeId,scope.employeeId,original.id,'FIN03 correction')
      expect(reversal.dateKey).toBe('2026-12-15')
      const rows=await db.employeeLedgerEntries.toArray()
      expect(calculatePeriodPayrollExpense(rows,scope.storeId,'2026-12-10','2026-12-10')).toBe(1000)
      expect(calculatePeriodPayrollExpense(rows,scope.storeId,'2026-12-15','2026-12-15')).toBe(-1000)
    } finally { vi.useRealTimers() }
  })

  it('rejects a non-cash reversal on an already closed posting day without changing its original',async()=>{
    const original=await postEmployeeMovement(bonus)
    await close('2026-12-15')
    vi.setSystemTime(new Date('2026-12-14T21:30:00Z'))
    try {
      await expect(reverseEmployeeMovement(scope.storeId,scope.employeeId,original.id,'FIN03 correction')).rejects.toThrow('تم إقفال هذا اليوم')
      expect(await db.employeeLedgerEntries.toArray()).toEqual([original])
    } finally { vi.useRealTimers() }
  })

  it('uses exact signed totals even when an intermediate sum exceeds the safe range',()=>{
    const max=Number.MAX_SAFE_INTEGER
    const a=row('max',max),b=row('small',2)
    const reverse=row('reverse',2,{movementType:'reversal',payableDelta:-2,reversalOfId:b.id})
    expect(summarizeEmployeeLedger([a,b,reverse])).toMatchObject({earned:max,payable:max})
    expect(summarizeEmployeeLedger([reverse,b,a])).toMatchObject({earned:max,payable:max})
    expect(()=>summarizeEmployeeLedger([a,b])).toThrow('الحد الحسابي الآمن')
    expect(()=>summarizeEmployeeLedger([b,b])).toThrow('مكررة')
  })

  it('rejects an unsafe projected employee ledger without persisting the attempted movement',async()=>{
    await postEmployeeMovement({...bonus,amountYer:Number.MAX_SAFE_INTEGER,idempotencyKey:'fin03-max'})
    await expect(postEmployeeMovement({...bonus,amountYer:2,idempotencyKey:'fin03-overflow'})).rejects.toThrow('الحد الحسابي الآمن')
    expect(await db.employeeLedgerEntries.count()).toBe(1)
    expect((await getEmployeeBalance(scope.storeId,scope.employeeId)).payable).toBe(Number.MAX_SAFE_INTEGER)
    expect(await db.cashMovements.count()).toBe(0)
  })

  it('rejects impossible or out-of-domain payroll calendar dates before any write',async()=>{
    for(const invalid of ['2026-02-30','2026-13-01','0000-01-01']){
      await expect(createPayTerm({...termInput,effectiveFrom:invalid})).rejects.toThrow('حدد تاريخ بدء سريان الاتفاق')
      await expect(postEmployeeMovement({...bonus,dateKey:invalid})).rejects.toThrow('تاريخ حركة الموظف غير صالح')
    }
    const term=await createPayTerm(termInput)
    await expect(recordWork({...scope,payTermId:term.id,workDate:'2026-02-30',workUnit:'day',quantity:1})).rejects.toThrow('أدخل تاريخاً وكمية عمل صحيحة')
    expect(await db.employeePayTerms.count()).toBe(1)
    expect(await db.employeeWorkEntries.count()).toBe(0)
    expect(await db.employeeLedgerEntries.count()).toBe(0)
  })
})
