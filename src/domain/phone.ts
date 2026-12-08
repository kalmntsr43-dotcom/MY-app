export function normalizeYemenPhone(rawPhone: string): string | null {
  const asciiPhone = rawPhone.replace(/[٠-٩۰-۹]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹'.indexOf(digit) % 10))
  const digits = asciiPhone.replace(/\D/g, '')
  if (!digits) return null

  if (digits.startsWith('00')) {
    const international = digits.slice(2)
    return international.length >= 8 && international.length <= 15 ? international : null
  }
  if (digits.startsWith('967')) {
    return digits.length === 12 ? digits : null
  }
  if (digits.startsWith('0') && digits.length === 10) {
    return `967${digits.slice(1)}`
  }
  if (digits.startsWith('7') && digits.length === 9) {
    return `967${digits}`
  }

  return digits.length >= 8 && digits.length <= 15 ? digits : null
}
