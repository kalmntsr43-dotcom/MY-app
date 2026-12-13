export type ReceiptPaperWidth = '58mm' | '80mm' | 'a4'
export type ReceiptFontSize = 'small' | 'normal' | 'large'
export interface PrintPreferences { paperWidth: ReceiptPaperWidth; fontSize: ReceiptFontSize; receiptFooter?: string; receiptPhone?: string; receiptAddress?: string; receiptLogo?: string }
export const DEFAULT_PRINT_PREFERENCES: PrintPreferences = { paperWidth: '80mm', fontSize: 'normal' }
export const MAX_RECEIPT_FOOTER_LENGTH = 120
function containsControlCharacter(value: string): boolean {
  return Array.from(value).some(character=>{const code=character.charCodeAt(0);return code<=31 || code===127})
}
function validFooter(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_RECEIPT_FOOTER_LENGTH && !containsControlCharacter(value)
}
// Only bounded, locally encoded raster images are accepted; no SVG or remote URLs.
export const MAX_RECEIPT_LOGO_LENGTH = 160000
export function receiptLogo(preferences: PrintPreferences): string {
  const value = preferences.receiptLogo
  return typeof value === 'string' && value.length <= MAX_RECEIPT_LOGO_LENGTH && /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(value) ? value : ''
}
export const MAX_RECEIPT_PHONE_LENGTH = 40
export const MAX_RECEIPT_ADDRESS_LENGTH = 100
function validContact(value: unknown, limit: number): value is string {
  return typeof value === 'string' && value.length <= limit && !containsControlCharacter(value)
}
export function receiptContactLines(preferences: PrintPreferences): string[] {
  const phone = validContact(preferences.receiptPhone, MAX_RECEIPT_PHONE_LENGTH) ? preferences.receiptPhone.trim() : ''
  const address = validContact(preferences.receiptAddress, MAX_RECEIPT_ADDRESS_LENGTH) ? preferences.receiptAddress.trim() : ''
  return [phone ? 'هاتف: '+phone : '',address ? 'العنوان: '+address : ''].filter(Boolean)
}
export function receiptFooter(preferences: PrintPreferences, fallback: string): string {
  return validFooter(preferences.receiptFooter) ? preferences.receiptFooter.trim() : fallback
}
export function defaultReceiptFooter(activity: string): string {
  return activity === 'restaurant' ? 'شكراً لزيارتكم' : activity === 'pharmacy' ? '' : 'شكراً لتعاملكم معنا'
}
const PAPER_WIDTHS = new Set<ReceiptPaperWidth>(['58mm', '80mm', 'a4'])
const FONT_SIZES = new Set<ReceiptFontSize>(['small', 'normal', 'large'])
function storageKey(storeId: string): string { return `daftar-print-preferences-v1:${storeId}` }
function normalize(value: unknown): PrintPreferences {
  if (!value || typeof value !== 'object') return { ...DEFAULT_PRINT_PREFERENCES }
  const candidate = value as Partial<PrintPreferences>
  return {
    paperWidth: PAPER_WIDTHS.has(candidate.paperWidth as ReceiptPaperWidth) ? candidate.paperWidth as ReceiptPaperWidth : DEFAULT_PRINT_PREFERENCES.paperWidth,
    fontSize: FONT_SIZES.has(candidate.fontSize as ReceiptFontSize) ? candidate.fontSize as ReceiptFontSize : DEFAULT_PRINT_PREFERENCES.fontSize,
    ...(receiptLogo(candidate as PrintPreferences) ? { receiptLogo: receiptLogo(candidate as PrintPreferences) } : {}),
    ...(validFooter(candidate.receiptFooter) ? { receiptFooter: candidate.receiptFooter.trim() } : {}),
    ...(validContact(candidate.receiptPhone, MAX_RECEIPT_PHONE_LENGTH) ? { receiptPhone: candidate.receiptPhone.trim() } : {}),
    ...(validContact(candidate.receiptAddress, MAX_RECEIPT_ADDRESS_LENGTH) ? { receiptAddress: candidate.receiptAddress.trim() } : {}),
  }
}
/** Printer width is device-specific, so preferences stay local to this device and store. */
export function getPrintPreferences(storeId: string): PrintPreferences {
  if (!storeId.trim()) return { ...DEFAULT_PRINT_PREFERENCES }
  try { const raw = localStorage.getItem(storageKey(storeId)); return raw ? normalize(JSON.parse(raw) as unknown) : { ...DEFAULT_PRINT_PREFERENCES } }
  catch { return { ...DEFAULT_PRINT_PREFERENCES } }
}
export function savePrintPreferences(storeId: string, preferences: PrintPreferences): void {
  if (!storeId.trim()) throw new Error('معرف المحل غير صالح؛ لم نحفظ إعدادات الطباعة.')
  if (!PAPER_WIDTHS.has(preferences.paperWidth) || !FONT_SIZES.has(preferences.fontSize)) throw new Error('إعدادات الطباعة غير صالحة.')
  if (preferences.receiptFooter !== undefined && !validFooter(preferences.receiptFooter)) throw new Error('عبارة الفاتورة غير صالحة؛ اكتب عبارة من سطر واحد لا تتجاوز 120 حرفاً.')
  if ((preferences.receiptPhone !== undefined && !validContact(preferences.receiptPhone, MAX_RECEIPT_PHONE_LENGTH)) || (preferences.receiptAddress !== undefined && !validContact(preferences.receiptAddress, MAX_RECEIPT_ADDRESS_LENGTH))) throw new Error('راجع بيانات التواصل؛ يجب أن يكون كل حقل سطراً واحداً ضمن الحد المسموح.')
  if (preferences.receiptLogo && !receiptLogo(preferences)) throw new Error('شعار الفاتورة غير صالح أو يتجاوز الحجم المسموح.')
  localStorage.setItem(storageKey(storeId), JSON.stringify(normalize(preferences)))
}
export function buildReceiptPrintCss(preferences: PrintPreferences): string {
  const selected = normalize(preferences)
  const contentWidth = selected.paperWidth === '58mm' ? '54mm' : selected.paperWidth === '80mm' ? '74mm' : '186mm'
  const pageSize = selected.paperWidth === 'a4' ? 'A4 portrait' : `${selected.paperWidth} auto`
  const pageMargin = selected.paperWidth === '58mm' ? '2mm' : selected.paperWidth === '80mm' ? '3mm' : '12mm'
  const fontSize = selected.fontSize === 'small' ? 11 : selected.fontSize === 'large' ? 15 : 13
  const titleSize = selected.fontSize === 'small' ? 17 : selected.fontSize === 'large' ? 23 : 20
  return `
    @page { size: ${pageSize}; margin: ${pageMargin}; }
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; background: #fff; color: #0f2238; }
    body { width: ${contentWidth}; max-width: 100%; margin: 0 auto; padding: 12px; font-family: Tahoma, Arial, sans-serif; font-size: ${fontSize}px; line-height: 1.5; }
    h1 { margin: 0 0 8px; color: #0f2a47; font-size: ${titleSize}px; }
    h2, h3 { color: #0f2a47; }
    .muted { color: #64748b; font-size: .9em; }
    table { width: 100%; border-collapse: collapse; table-layout: fixed; margin: 14px 0; font-size: inherit; }
    th, td { padding: 7px 4px; border-bottom: 1px solid #e2e8f0; text-align: right; vertical-align: top; overflow-wrap: anywhere; }
    th { color: #0f2a47; font-weight: 700; }
    td:last-child, th:last-child { text-align: left; }
    .totals { border-top: 2px solid #0f2a47; padding-top: 8px; }
    .line { display: flex; justify-content: space-between; gap: 10px; padding: 4px 0; }
    .grand { color: #0f2a47; font-size: 1.2em; font-weight: 800; }
    .actions { display: flex; gap: 8px; margin-top: 18px; }
    .actions button { border: 0; border-radius: 8px; background: #0f2a47; color: #fff; padding: 9px 14px; font-weight: 700; }
    .receipt-logo { display:block; max-width:100%; width:96px; height:72px; object-fit:contain; margin:0 auto 8px; break-inside:avoid; }
    .receipt-custom-footer { text-align:center; margin-top:16px; overflow-wrap:anywhere; white-space:pre-wrap; }
    .cancelled { border: 1px solid #b91c1c; color: #991b1b; padding: 8px; font-weight: 800; }
    @media print {
      body { width: 100%; max-width: none; margin: 0; padding: 0; }
      .actions { display: none !important; }
      .restaurant-print-receipt { width: ${contentWidth} !important; max-width: 100% !important; margin: 0 auto !important; padding: 0 !important; font-size: ${fontSize}px !important; }
      tr { break-inside: avoid; }
    }
  `
}
export function buildA4StatementPrintCss(): string {
  return `
    @page { size: A4 portrait; margin: 12mm; }
    * { box-sizing: border-box; }
    body { margin: 0; padding: 0; color: #0f2238; font-family: Tahoma, Arial, sans-serif; font-size: 12px; line-height: 1.6; }
    h2, h3 { color: #0f2a47; }
    table { width: 100%; border-collapse: collapse; margin: 16px 0; }
    th, td { border: 1px solid #cbd5e1; padding: 7px; text-align: right; vertical-align: top; }
    th { background: #f1f5f9; }
    thead { display: table-header-group; }
    tr { break-inside: avoid; }
    .statement-total { margin-top: 16px; padding-top: 10px; border-top: 2px solid #0f2a47; font-size: 16px; font-weight: 800; }
    .actions { margin-top: 18px; }
    @media print { .actions { display: none !important; } }
  `
}
