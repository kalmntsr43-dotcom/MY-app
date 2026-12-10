import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { getStableDeviceId } from './deviceIdentity'

describe('هوية الجهاز المحلية', () => {
  it('ينشئ هوية عشوائية ثابتة عبر الاستدعاءات المتكررة', async () => {
    const first = await getStableDeviceId()
    const second = await getStableDeviceId()
    expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i)
    expect(second).toBe(first)
  })

  it('يوحّد الإنشاء المتزامن عبر التبويبات في هوية واحدة', async () => {
    const identities = await Promise.all(Array.from({ length: 8 }, () => getStableDeviceId()))
    expect(new Set(identities).size).toBe(1)
  })
})
