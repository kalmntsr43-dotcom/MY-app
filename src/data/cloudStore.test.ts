import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getSupabaseClient } from '../supabaseClient'
import type { Store } from '../domain/types'
import { linkPendingCloudStore } from './cloudStore'

vi.mock('../supabaseClient', () => ({
  getSupabaseClient: vi.fn(),
}))

const STORE_ID = '10000000-0000-4000-8000-000000000001'
const USER_ID = '20000000-0000-4000-8000-000000000001'
const SETUP_KEY = '30000000-0000-4000-8000-000000000001'
const SNAPSHOT_ID = '40000000-0000-4000-8000-000000000001'

const store: Store = {
  id: STORE_ID,
  storeId: STORE_ID,
  name: 'متجر الاختبار',
  activity: 'grocery',
  role: 'owner',
  ownerUserId: USER_ID,
  syncStatus: 'pending_link',
  preventNegativeStock: true,
  onboardingCompleted: true,
  createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
}

function configureClient(
  rpcResponses: Array<{ data: unknown; error: unknown }>,
  user: { id: string } | null = { id: USER_ID },
  authError: unknown = null,
) {
  const rpc = vi.fn(async (_name: string, _args: Record<string, unknown>) =>
    rpcResponses.shift() ?? { data: null, error: new Error('unexpected_rpc') },
  )
  const client = {
    auth: { getUser: vi.fn(async () => ({ data: { user }, error: authError })) },
    rpc,
  }
  vi.mocked(getSupabaseClient).mockReturnValue(client as unknown as ReturnType<typeof getSupabaseClient>)
  return { client, rpc }
}

const linkedResponse = {
  store_id: STORE_ID,
  owner_user_id: USER_ID,
  owner_membership_status: 'active',
  owner_membership_role: 'owner',
  currency_code: 'YER',
  protocol_version: 1,
  request_outcome: 'created',
}

const snapshotResponse = {
  snapshot_id: SNAPSHOT_ID,
  store_id: STORE_ID,
  total_rows: 1,
  base_revision: 7,
}

describe('ربط المحل المحلي بالسحابة', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('يربط المحل بهويته المحلية ومفتاح الإعداد الأصلي ثم ينشئ نقطة اللقطة', async () => {
    const { rpc } = configureClient([
      { data: linkedResponse, error: null },
      { data: snapshotResponse, error: null },
    ])

    const result = await linkPendingCloudStore(store, SETUP_KEY)

    expect(result).toEqual({
      storeId: STORE_ID,
      ownerUserId: USER_ID,
      snapshotId: SNAPSHOT_ID,
      snapshotRequestKey: `link-bootstrap:${SETUP_KEY}`,
      baseRevision: 7,
    })
    expect(rpc).toHaveBeenNthCalledWith(1, 'link_pending_store_for_current_user', {
      p_store_id: STORE_ID,
      p_idempotency_key: SETUP_KEY,
      p_name: 'متجر الاختبار',
      p_activity: 'grocery',
      p_prevent_negative_stock: true,
      p_protocol_version: 1,
    })
    expect(rpc).toHaveBeenNthCalledWith(2, 'begin_store_snapshot', {
      p_store_id: STORE_ID,
      p_request_key: `link-bootstrap:${SETUP_KEY}`,
    })
  })

  it('يرسل نوع نشاط المطعم كما هو إلى الربط السحابي', async () => {
    const { rpc } = configureClient([
      { data: linkedResponse, error: null },
      { data: snapshotResponse, error: null },
    ])
    await linkPendingCloudStore({ ...store, activity: 'restaurant', name: 'مطعم الاختبار' }, SETUP_KEY)
    expect(rpc).toHaveBeenNthCalledWith(1, 'link_pending_store_for_current_user', expect.objectContaining({
      p_activity: 'restaurant',
      p_name: 'مطعم الاختبار',
    }))
  })

  it('يرفض المحل الذي ليس في حالة انتظار الربط قبل أي اتصال', async () => {
    const { rpc } = configureClient([])
    await expect(linkPendingCloudStore({ ...store, syncStatus: 'linked' }, SETUP_KEY))
      .rejects.toThrow('لا يمكن بدء ربط سحابي')
    expect(rpc).not.toHaveBeenCalled()
  })

  it('يرفض مفتاح إعداد غير صالح قبل الاتصال', async () => {
    const { rpc } = configureClient([])
    await expect(linkPendingCloudStore(store, 'not-a-uuid'))
      .rejects.toThrow('هوية المحل أو مفتاح الإعداد الأصلي')
    expect(rpc).not.toHaveBeenCalled()
  })

  it('يرفض ربط المحل إذا لم يطابق مالكه حساب الجلسة', async () => {
    const { rpc } = configureClient([], { id: 'another-user' })
    await expect(linkPendingCloudStore(store, SETUP_KEY))
      .rejects.toThrow('حساب الدخول الحالي لا يطابق مالك المحل')
    expect(rpc).not.toHaveBeenCalled()
  })

  it('يرفض نتيجة RPC التي لا تؤكد عضوية المالك والعملة والهوية', async () => {
    const { rpc } = configureClient([
      { data: { ...linkedResponse, owner_membership_role: 'manager' }, error: null },
    ])
    await expect(linkPendingCloudStore(store, SETUP_KEY))
      .rejects.toThrow('لم تتطابق هوية المحل أو عضوية المالك')
    expect(rpc).toHaveBeenCalledTimes(1)
  })

  it('يرفض لقطة تحتوي سجلات سحابية غير سجل المحل', async () => {
    const { rpc } = configureClient([
      { data: linkedResponse, error: null },
      { data: { ...snapshotResponse, total_rows: 2 }, error: null },
    ])
    await expect(linkPendingCloudStore(store, SETUP_KEY))
      .rejects.toThrow('المحل السحابي ليس فارغاً')
    expect(rpc).toHaveBeenCalledTimes(2)
  })

  it('يرفض مؤشر لقطة يتجاوز المجال الصحيح الآمن في JavaScript', async () => {
    configureClient([
      { data: linkedResponse, error: null },
      { data: { ...snapshotResponse, base_revision: Number.MAX_SAFE_INTEGER + 1 }, error: null },
    ])
    await expect(linkPendingCloudStore(store, SETUP_KEY))
      .rejects.toThrow('مؤشر بداية اللقطة')
  })

  it('لا يتجاوز أخطاء المصادقة أو أخطاء RPC', async () => {
    const authFailure = new Error('auth_unavailable')
    const authClient = configureClient([], { id: USER_ID }, authFailure)
    await expect(linkPendingCloudStore(store, SETUP_KEY)).rejects.toBe(authFailure)
    expect(authClient.rpc).not.toHaveBeenCalled()

    const rpcFailure = new Error('link_rpc_unavailable')
    const rpcClient = configureClient([{ data: null, error: rpcFailure }])
    await expect(linkPendingCloudStore(store, SETUP_KEY)).rejects.toBe(rpcFailure)
    expect(rpcClient.rpc).toHaveBeenCalledTimes(1)
  })
})

it('links pharmacy through the original idempotent cloud protocol',async()=>{
  const {rpc}=configureClient([{data:linkedResponse,error:null},{data:snapshotResponse,error:null}])
  await linkPendingCloudStore({...store,activity:'pharmacy'},SETUP_KEY)
  expect(rpc).toHaveBeenNthCalledWith(1,'link_pending_store_for_current_user',expect.objectContaining({p_activity:'pharmacy',p_store_id:STORE_ID,p_idempotency_key:SETUP_KEY}))
})
