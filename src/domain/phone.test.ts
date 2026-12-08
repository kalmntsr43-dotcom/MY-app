import { describe, expect, it } from 'vitest'
import { normalizeYemenPhone } from './phone'

describe('توحيد أرقام الهاتف اليمنية للمراسلة', () => {
  it('يضيف مفتاح اليمن للرقم المحلي الذي يبدأ بصفر', () => {
    expect(normalizeYemenPhone('0777 123 456')).toBe('967777123456')
  })

  it('يضيف مفتاح اليمن للرقم المحلي من دون الصفر', () => {
    expect(normalizeYemenPhone('777123456')).toBe('967777123456')
  })

  it('يحوّل الأرقام العربية والفارسية إلى أرقام لاتينية', () => {
    expect(normalizeYemenPhone('٠٧٧٧١٢٣٤٥٦')).toBe('967777123456')
    expect(normalizeYemenPhone('۰۷۷۷۱۲۳۴۵۶')).toBe('967777123456')
  })

  it('يحافظ على الرقم الدولي الصحيح', () => {
    expect(normalizeYemenPhone('+967 777 123 456')).toBe('967777123456')
  })

  it('يرفض الرقم القصير أو الفارغ', () => {
    expect(normalizeYemenPhone('12345')).toBeNull()
    expect(normalizeYemenPhone('')).toBeNull()
  })
})
