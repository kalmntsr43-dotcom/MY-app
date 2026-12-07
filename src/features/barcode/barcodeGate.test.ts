import { describe, expect, it } from 'vitest'
import { acceptCameraBarcode } from './barcodeGate'

describe('المسح المتواصل للباركود بالكاميرا', () => {
  it('يقبل منتجاً جديداً فور ظهوره', () => {
    expect(acceptCameraBarcode(' 6281001 ', { lastValue: '', emptyFrames: 0 })).toEqual({
      accepted: true,
      next: { lastValue: '6281001', emptyFrames: 0 },
    })
  })

  it('لا يكرر قراءة الرمز نفسه في الإطارات المتتالية', () => {
    const first = acceptCameraBarcode('6281001', { lastValue: '', emptyFrames: 0 })
    expect(acceptCameraBarcode('6281001', first.next).accepted).toBe(false)
  })

  it('يعيد السماح بمسح المنتج نفسه بعد اختفائه من مجال الكاميرا', () => {
    let gate = acceptCameraBarcode('6281001', { lastValue: '', emptyFrames: 0 }).next
    gate = acceptCameraBarcode('', gate).next
    gate = acceptCameraBarcode('', gate).next
    gate = acceptCameraBarcode('', gate).next
    expect(acceptCameraBarcode('6281001', gate).accepted).toBe(true)
  })

  it('لا يعيد التسليح قبل اكتمال عدد الإطارات الفارغة', () => {
    let gate = acceptCameraBarcode('6281001', { lastValue: '', emptyFrames: 0 }).next
    gate = acceptCameraBarcode('', gate).next
    gate = acceptCameraBarcode('', gate).next
    expect(acceptCameraBarcode('6281001', gate).accepted).toBe(false)
  })

  it('يقبل منتجاً مختلفاً دون انتظار اختفاء المنتج السابق', () => {
    const first = acceptCameraBarcode('6281001', { lastValue: '', emptyFrames: 0 })
    expect(acceptCameraBarcode('6281002', first.next).accepted).toBe(true)
  })
})
