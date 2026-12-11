import { describe, expect, it, vi } from 'vitest'
import { downloadStoreChanges, type StoreChangesRpcClient } from './storeChanges'

const storeId = '10000000-0000-4000-8000-000000000181'

function transaction(revision: number, sequenceNo = 1) {
  return {
    revision,
    transaction_id: revision + 100,
    committed_at: '2026-12-08T10:00:00.000Z',
    changes: [{
      sequence_no: sequenceNo,
      entity_type: 'product',
      entity_id: '20000000-0000-4000-8000-000000000181',
      operation: 'upsert',
      row_data: {
        id: '20000000-0000-4000-8000-000000000181',
        store_id: storeId,
        name: `منتج ${revision}`,
      },
    }],
  }
}

function createClient(responses: Array<{ data: unknown; error: unknown }>) {
  const rpc = vi.fn(async (_name: string, _args: Record<string, unknown>) =>
    responses.shift() ?? { data: null, error: new Error('unexpected_rpc') },
  )
  return { client: { rpc } as unknown as StoreChangesRpcClient, rpc }
}

describe('تنزيل سجل التغييرات التزايدية للمحل', () => {
  it('delivers a fully validated page before fetching the next one and preserves it on interruption', async () => {
    const { client, rpc } = createClient([
      { data: { store_id: storeId, after_revision: 0, next_revision: 1, current_revision: 2,
        transactions: [transaction(1)], has_more: true }, error: null },
      { data: null, error: new Error('network interrupted') },
      { data: { store_id: storeId, after_revision: 1, next_revision: 2, current_revision: 2,
        transactions: [transaction(2)], has_more: false }, error: null },
    ])
    const applied: number[] = []
    const apply = async (page: Awaited<ReturnType<typeof downloadStoreChanges>>['transactions']) => {
      applied.push(...page.map(tx => tx.revision))
    }
    await expect(downloadStoreChanges(client, storeId, 0, 1, apply)).rejects.toThrow('network interrupted')
    expect(applied).toEqual([1])
    const result = await downloadStoreChanges(client, storeId, 1, 1, apply)
    expect(applied).toEqual([1, 2])
    expect(result).toMatchObject({ transactions: [], nextRevision: 2, hasMore: false })
    expect(rpc.mock.calls.map(([, args]) => args.p_after_revision)).toEqual([0, 1, 1])
  })

  it('never delivers a partial page when a later transaction in that page is invalid', async () => {
    const { client } = createClient([{ data: {
      store_id: storeId, after_revision: 0, next_revision: 2, current_revision: 2,
      transactions: [transaction(1), { ...transaction(2), changes: [] }], has_more: false,
    }, error: null }])
    const apply = vi.fn(async () => {})
    await expect(downloadStoreChanges(client, storeId, 0, 2, apply)).rejects.toThrow('بلا تغييرات')
    expect(apply).not.toHaveBeenCalled()
  })

  it('stops before the next RPC when local application fails', async () => {
    const { client, rpc } = createClient([{ data: {
      store_id: storeId, after_revision: 0, next_revision: 1, current_revision: 2,
      transactions: [transaction(1)], has_more: true,
    }, error: null }])
    await expect(downloadStoreChanges(client, storeId, 0, 1, async () => { throw new Error('local write blocked') }))
      .rejects.toThrow('local write blocked')
    expect(rpc).toHaveBeenCalledTimes(1)
  })

  it('rejects a regressing server revision across pages', async () => {
    const { client } = createClient([
      { data: { store_id: storeId, after_revision: 0, next_revision: 1, current_revision: 3,
        transactions: [transaction(1)], has_more: true }, error: null },
      { data: { store_id: storeId, after_revision: 1, next_revision: 2, current_revision: 2,
        transactions: [transaction(2)], has_more: false }, error: null },
    ])
    await expect(downloadStoreChanges(client, storeId, 0, 1)).rejects.toThrow('خارج النطاق')
  })

  it('يجمع صفحات متعددة دون تقسيم المعاملة ويحرك المؤشر بالتتابع', async () => {
    const { client, rpc } = createClient([
      { data: {
        store_id: storeId, after_revision: 0, next_revision: 1, current_revision: 2,
        transactions: [transaction(1)], has_more: true,
      }, error: null },
      { data: {
        store_id: storeId, after_revision: 1, next_revision: 2, current_revision: 2,
        transactions: [transaction(2)], has_more: false,
      }, error: null },
    ])

    const result = await downloadStoreChanges(client, storeId, 0, 1)

    expect(result.transactions.map((item) => item.revision)).toEqual([1, 2])
    expect(result.nextRevision).toBe(2)
    expect(result.currentRevision).toBe(2)
    expect(result.transactions[1].changes[0].rowData.name).toBe('منتج 2')
    expect(rpc.mock.calls.map(([, args]) => args.p_after_revision)).toEqual([0, 1])
  })

  it('returns a bounded prefix and resumes from its last complete revision', async () => {
    const responses = Array.from({ length: 101 }, (_, i) => ({
      data: {
        store_id: storeId, after_revision: i, next_revision: i + 1,
        current_revision: 101, transactions: [transaction(i + 1)], has_more: i < 100,
      },
      error: null,
    }))
    const { client, rpc } = createClient(responses)
    const first = await downloadStoreChanges(client, storeId, 0, 1)
    expect(first).toMatchObject({ nextRevision: 100, currentRevision: 101, hasMore: true })
    expect(first.transactions).toHaveLength(100)
    expect(rpc).toHaveBeenCalledTimes(100)
    const next = await downloadStoreChanges(client, storeId, first.nextRevision, 1)
    expect(next).toMatchObject({ nextRevision: 101, hasMore: false })
    expect(next.transactions.map(item => item.revision)).toEqual([101])
  })

  it('rejects a premature final page rather than report a stale device synchronized', async () => {
    const { client } = createClient([{ data: {
      store_id: storeId, after_revision: 0, next_revision: 1, current_revision: 2,
      transactions: [transaction(1)], has_more: false,
    }, error: null }])
    await expect(downloadStoreChanges(client, storeId, 0)).rejects.toThrow('قبل آخر مراجعة')
  })

  it('rejects a response exceeding the requested page size', async () => {
    const { client } = createClient([{ data: {
      store_id: storeId, after_revision: 0, next_revision: 2, current_revision: 2,
      transactions: [transaction(1), transaction(2)], has_more: false,
    }, error: null }])
    await expect(downloadStoreChanges(client, storeId, 0, 1)).rejects.toThrow('الحجم المطلوب')
  })

  it('accepts a progressing short page when another device commits during the read', async () => {
    const { client } = createClient([
      { data: { store_id: storeId, after_revision: 0, next_revision: 1, current_revision: 1,
        transactions: [transaction(1)], has_more: true }, error: null },
      { data: { store_id: storeId, after_revision: 1, next_revision: 2, current_revision: 2,
        transactions: [transaction(2)], has_more: false }, error: null },
    ])
    const result = await downloadStoreChanges(client, storeId, 0, 2)
    expect(result.transactions.map(item => item.revision)).toEqual([1, 2])
  })

  it('يعيد المؤشر كما هو عندما لا توجد تغييرات جديدة', async () => {
    const { client } = createClient([{
      data: {
        store_id: storeId, after_revision: 8, next_revision: 8, current_revision: 8,
        transactions: [], has_more: false,
      },
      error: null,
    }])

    const result = await downloadStoreChanges(client, storeId, 8)
    expect(result.transactions).toEqual([])
    expect(result.nextRevision).toBe(8)
  })

  it('يرفض معاملة لا تحتوي على تغييرات', async () => {
    const { client } = createClient([{
      data: {
        store_id: storeId, after_revision: 0, next_revision: 1, current_revision: 1,
        transactions: [{ ...transaction(1), changes: [] }], has_more: false,
      },
      error: null,
    }])

    await expect(downloadStoreChanges(client, storeId, 0))
      .rejects.toThrow('بلا تغييرات')
  })

  it('يرفض تغييرات من محل آخر', async () => {
    const other = transaction(1)
    other.changes[0].row_data.store_id = '10000000-0000-4000-8000-000000000182'
    const { client } = createClient([{
      data: {
        store_id: storeId, after_revision: 0, next_revision: 1, current_revision: 1,
        transactions: [other], has_more: false,
      },
      error: null,
    }])

    await expect(downloadStoreChanges(client, storeId, 0))
      .rejects.toThrow('من محل آخر')
  })

  it('يرفض تكرار رقم المراجعة أو تراجع المؤشر', async () => {
    const { client } = createClient([{
      data: {
        store_id: storeId, after_revision: 4, next_revision: 4, current_revision: 4,
        transactions: [transaction(4)], has_more: false,
      },
      error: null,
    }])

    await expect(downloadStoreChanges(client, storeId, 4))
      .rejects.toThrow('فجوة في تسلسل مراجعات المزامنة')
  })

  it('يرفض تجاوز حجم الصفحة المسموح قبل الاتصال بالخادم', async () => {
    const { client, rpc } = createClient([])
    await expect(downloadStoreChanges(client, storeId, 0, 101))
      .rejects.toThrow('حجم صفحة تغييرات المزامنة غير صالح')
    expect(rpc).not.toHaveBeenCalled()
  })
  it('يرفض فجوة مراجعة قبل تسليم المعاملة إلى طبقة التطبيق', async () => {
    const { client } = createClient([{
      data: {
        store_id: storeId, after_revision: 0, next_revision: 2, current_revision: 2,
        transactions: [transaction(2)], has_more: false,
      },
      error: null,
    }])

    await expect(downloadStoreChanges(client, storeId, 0))
      .rejects.toThrow('فجوة في تسلسل مراجعات المزامنة')
  })

})


it('advances an empty projected cashier revision only with matching server and caller role',async()=>{
  const page={store_id:storeId,after_revision:0,next_revision:1,current_revision:1,scope_role:'cashier',transactions:[{...transaction(1),changes:[],role_projected:true}],has_more:false}
  const good=createClient([{data:page,error:null}])
  const result=await downloadStoreChanges(good.client,storeId,0,undefined,undefined,'cashier')
  expect(result.transactions).toMatchObject([{revision:1,changes:[],roleProjected:true}])
  const bad=createClient([{data:page,error:null}])
  await expect(downloadStoreChanges(bad.client,storeId,0,undefined,undefined,'owner')).rejects.toThrow()
  const unbound=createClient([{data:page,error:null}])
  await expect(downloadStoreChanges(unbound.client,storeId,0)).rejects.toThrow()
})
