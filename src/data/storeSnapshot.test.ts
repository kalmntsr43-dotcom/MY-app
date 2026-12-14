import { describe, expect, it, vi } from 'vitest'
import { createStoreRestoreRequestKey, downloadStoreSnapshot, type SnapshotRpcClient } from './storeSnapshot'

function createClient(responses: Array<{ data: unknown; error: unknown }>) {
  const rpc = vi.fn(async (_name: string, _args: Record<string, unknown>) => responses.shift() ?? { data: null, error: new Error('unexpected_rpc') })
  return { client: { rpc } as unknown as SnapshotRpcClient, rpc }
}

const row = (ordinal: number, entityType: string, id: string) => ({
  ordinal,
  entity_type: entityType,
  entity_id: id,
  row_data: { id, name: `row-${ordinal}` },
})

describe('تنزيل لقطة المحل المقسمة إلى صفحات', () => {
  it('allocates a fresh server request identity for every independent restore', () => {
    const keys = Array.from({ length: 20 }, () => createStoreRestoreRequestKey())
    expect(new Set(keys).size).toBe(keys.length)
    expect(keys.every(key => key.startsWith('device-restore:'))).toBe(true)
  })

  it('يجمع الصفحات بالترتيب ويتحقق من الاكتمال ثم يغلق اللقطة', async () => {
    const { client, rpc } = createClient([
      { data: { snapshot_id: 'snapshot-1', store_id: 'store-1', total_rows: 3, base_revision: 12, created_at: '2026-12-08T10:00:00Z', expires_at: '2026-12-09T10:00:00Z' }, error: null },
      { data: { snapshot_id: 'snapshot-1', store_id: 'store-1', total_rows: 3, base_revision: 12, rows: [row(1,'customer','c1'),row(2,'product','p1')], next_ordinal: 2, done: false }, error: null },
      { data: { snapshot_id: 'snapshot-1', store_id: 'store-1', total_rows: 3, base_revision: 12, rows: [row(3,'store','s1')], next_ordinal: 3, done: true }, error: null },
      { data: true, error: null },
    ])

    const snapshot = await downloadStoreSnapshot(client, 'store-1', 'restore-request-1', 2)

    expect(snapshot.rows.map((item) => item.ordinal)).toEqual([1, 2, 3])
    expect(snapshot.totalRows).toBe(3)
    expect(snapshot.baseRevision).toBe(12)
    expect(snapshot.rows[1].row_data.name).toBe('row-2')
    expect(rpc.mock.calls.map(([name]) => name)).toEqual([
      'begin_store_snapshot',
      'read_store_snapshot',
      'read_store_snapshot',
      'finish_store_snapshot',
    ])
  })

  it('يرفض فجوة في تسلسل الصفحات ولا يغلق لقطة غير مكتملة', async () => {
    const { client, rpc } = createClient([
      { data: { snapshot_id: 'snapshot-2', store_id: 'store-1', total_rows: 2, base_revision: 2, created_at: '2026-12-08T10:00:00Z', expires_at: '2026-12-09T10:00:00Z' }, error: null },
      { data: { snapshot_id: 'snapshot-2', store_id: 'store-1', total_rows: 2, base_revision: 2, rows: [row(2,'product','p2')], next_ordinal: 2, done: true }, error: null },
    ])

    await expect(downloadStoreSnapshot(client, 'store-1', 'restore-request-2', 2))
      .rejects.toThrow('تسلسل صفحات الاستعادة غير مكتمل')
    expect(rpc).toHaveBeenCalledTimes(2)
  })

  it('يرفض استجابة تتغير فيها هوية اللقطة أو عدد سجلاتها', async () => {
    const { client } = createClient([
      { data: { snapshot_id: 'snapshot-3', store_id: 'store-1', total_rows: 1, base_revision: 3, created_at: '2026-12-08T10:00:00Z', expires_at: '2026-12-09T10:00:00Z' }, error: null },
      { data: { snapshot_id: 'another-snapshot', store_id: 'store-1', total_rows: 1, base_revision: 3, rows: [row(1,'store','s1')], next_ordinal: 1, done: true }, error: null },
    ])

    await expect(downloadStoreSnapshot(client, 'store-1', 'restore-request-3'))
      .rejects.toThrow('تغيرت هوية اللقطة')
  })

  it('SYNC07 rejects a repeated entity across pages before finishing the snapshot', async () => {
    const identity = { snapshot_id: 'duplicate-snapshot', store_id: 'store-1', total_rows: 3, base_revision: 7 }
    const { client, rpc } = createClient([
      { data: { ...identity, created_at: '2026-12-08T10:00:00Z', expires_at: '2026-12-09T10:00:00Z' }, error: null },
      { data: { ...identity, rows: [row(1,'product','p1'),row(2,'customer','c1')], next_ordinal: 2, done: false }, error: null },
      { data: { ...identity, rows: [row(3,'product','p1')], next_ordinal: 3, done: true }, error: null },
    ])

    await expect(downloadStoreSnapshot(client, 'store-1', 'restore-duplicate', 2))
      .rejects.toThrow('تحتوي لقطة المحل على سجل مكرر')
    expect(rpc.mock.calls.map(([name]) => name)).toEqual([
      'begin_store_snapshot', 'read_store_snapshot', 'read_store_snapshot',
    ])
  })

  it('SYNC07 permits equal IDs in different entity types', async () => {
    const identity = { snapshot_id: 'distinct-types', store_id: 'store-1', total_rows: 2, base_revision: 7 }
    const { client, rpc } = createClient([
      { data: { ...identity, created_at: '2026-12-08T10:00:00Z', expires_at: '2026-12-09T10:00:00Z' }, error: null },
      { data: { ...identity, rows: [row(1,'product','shared-id'),row(2,'customer','shared-id')], next_ordinal: 2, done: true }, error: null },
      { data: true, error: null },
    ])

    const snapshot = await downloadStoreSnapshot(client, 'store-1', 'restore-distinct', 2)
    expect(snapshot.rows).toHaveLength(2)
    expect(rpc.mock.calls.map(([name]) => name)).toEqual([
      'begin_store_snapshot', 'read_store_snapshot', 'finish_store_snapshot',
    ])
  })

  it.each(['page', 'finish'] as const)('SYNC07 retries an independent restore safely after a lost %s response', async (failurePoint) => {
    const firstKey = createStoreRestoreRequestKey()
    const nextKey = createStoreRestoreRequestKey()
    const stamp = { created_at: '2026-12-08T10:00:00Z', expires_at: '2026-12-09T10:00:00Z' }
    const first = { snapshot_id: 'interrupted-snapshot', store_id: 'store-1', total_rows: 2, base_revision: 7 }
    const next = { snapshot_id: 'fresh-snapshot', store_id: 'store-1', total_rows: 2, base_revision: 8 }
    const firstPage = { ...first, rows: [row(1,'product','p1')], next_ordinal: 1, done: false }
    const lastPage = { ...first, rows: [row(2,'store','store-1')], next_ordinal: 2, done: true }
    const lost = { data: null, error: new Error('network disconnected') }
    const { client, rpc } = createClient([
      { data: { ...first, ...stamp }, error: null },
      { data: firstPage, error: null },
      ...(failurePoint === 'finish' ? [{ data: lastPage, error: null }] : []),
      lost,
      { data: { ...next, ...stamp }, error: null },
      { data: { ...next, rows: [row(1,'product','p2')], next_ordinal: 1, done: false }, error: null },
      { data: { ...next, rows: [row(2,'store','store-1')], next_ordinal: 2, done: true }, error: null },
      { data: true, error: null },
    ])

    await expect(downloadStoreSnapshot(client, 'store-1', firstKey, 1)).rejects.toThrow('network disconnected')
    expect(rpc.mock.calls.filter(([name]) => name === 'finish_store_snapshot')).toHaveLength(failurePoint === 'finish' ? 1 : 0)
    const restored = await downloadStoreSnapshot(client, 'store-1', nextKey, 1)
    expect(restored.snapshotId).toBe(next.snapshot_id)
    expect(restored.baseRevision).toBe(8)
    expect(restored.rows.map(item => item.entity_id)).toEqual(['p2', 'store-1'])
    expect(rpc.mock.calls.filter(([name]) => name === 'begin_store_snapshot').map(([, args]) => args.p_request_key)).toEqual([firstKey, nextKey])
    expect(rpc.mock.calls.filter(([name, args]) => name === 'read_store_snapshot' && args.p_snapshot_id === next.snapshot_id).map(([, args]) => args.p_after_ordinal)).toEqual([0, 1])
    expect(rpc.mock.calls.at(-1)).toEqual(['finish_store_snapshot', { p_snapshot_id: next.snapshot_id }])
  })

  it('يرفض حجم صفحة غير صالح قبل الاتصال بالخادم', async () => {
    const { client, rpc } = createClient([])

    await expect(downloadStoreSnapshot(client, 'store-1', 'restore-request-4', 501))
      .rejects.toThrow('حجم صفحة استعادة البيانات غير صالح')
    expect(rpc).not.toHaveBeenCalled()
  })
})
