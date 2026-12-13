import { receiptLogo, DEFAULT_PRINT_PREFERENCES } from './printPreferences'

export interface PdfLine {
  label: string
  detail: string
  amount: string
}

export interface PdfDocumentInput {
  storeName: string
  title: string
  reference: string
  date: string
  rows: PdfLine[]
  totals: Array<{ label: string; value: string; emphasis?: boolean }>
  columns?: { label: string; detail: string; amount: string }
  receiptContact?: string[]
  receiptFooter?: string
}

function drawPage(input: PdfDocumentInput, rows: PdfLine[], page: number, pageCount: number, logo?: HTMLImageElement): string {
  const canvas = document.createElement('canvas')
  canvas.width = 1240
  canvas.height = 1754
  const context = canvas.getContext('2d')
  if (!context) throw new Error('تعذر تجهيز ملف PDF على هذا الجهاز')
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.direction = 'rtl'
  context.textAlign = 'right'
  context.fillStyle = '#0f2a47'
  context.font = 'bold 54px Tahoma, Arial, sans-serif'
  if (logo) {
    const scale=Math.min(160/logo.naturalWidth,100/logo.naturalHeight)
    const width=logo.naturalWidth*scale, height=logo.naturalHeight*scale
    context.drawImage(logo,80+(160-width)/2,30+(100-height)/2,width,height)
    context.fillText(input.storeName,1160,120,880)
  } else context.fillText(input.storeName, 1160, 120)
  context.fillStyle = '#00756f'
  context.fillRect(80, 155, 1080, 8)
  context.fillStyle = '#0f2a47'
  context.font = 'bold 42px Tahoma, Arial, sans-serif'
  context.fillText(input.title, 1160, 245)
  context.fillStyle = '#475569'
  context.font = '26px Tahoma, Arial, sans-serif'
  context.fillText(`رقم المستند: ${input.reference}`, 1160, 305)
  context.fillText(`التاريخ: ${input.date}`, 1160, 350)

  const contact = input.receiptContact?.filter(Boolean).join(' · ')
  if (contact) { context.font = '22px Tahoma, Arial, sans-serif'; context.fillText(contact,1160,385,1080) }

  let y = 440
  const rowHeight = 52
  context.fillStyle = '#f1f5f9'
  context.fillRect(80, y - 42, 1080, 58)
  context.fillStyle = '#0f2a47'
  context.font = 'bold 25px Tahoma, Arial, sans-serif'
  context.fillText(input.columns?.label ?? 'الصنف / البيان', 1125, y, 480)
  context.textAlign = 'center'
  context.fillText(input.columns?.detail ?? 'الكمية', 620, y, 420)
  context.textAlign = 'left'
  context.fillText(input.columns?.amount ?? 'المبلغ', 110, y, 390)
  context.textAlign = 'right'
  y += 72
  context.font = '24px Tahoma, Arial, sans-serif'
  for (const row of rows) {
    context.fillStyle = '#0f2238'
    context.fillText(row.label, 1125, y, 480)
    context.textAlign = 'center'
    context.fillStyle = '#475569'
    context.fillText(row.detail, 620, y, 420)
    context.textAlign = 'left'
    context.fillStyle = '#0f2238'
    context.fillText(row.amount, 110, y, 390)
    context.textAlign = 'right'
    context.strokeStyle = '#e2e8f0'
    context.beginPath()
    context.moveTo(80, y + 18)
    context.lineTo(1160, y + 18)
    context.stroke()
    y += rowHeight
  }

  if (page === pageCount - 1 && input.totals.length) {
    y += 35
    for (const total of input.totals) {
      context.fillStyle = total.emphasis ? '#0f2a47' : '#475569'
      context.font = total.emphasis ? 'bold 31px Tahoma, Arial, sans-serif' : '25px Tahoma, Arial, sans-serif'
      context.textAlign = 'right'
      context.fillText(total.label, 1125, y)
      context.textAlign = 'left'
      context.fillText(total.value, 110, y)
      y += 54
    }
  }
  context.fillStyle = '#64748b'
  context.font = '20px Tahoma, Arial, sans-serif'
  context.textAlign = 'center'
  if (page === pageCount - 1 && input.receiptFooter) context.fillText(input.receiptFooter,620,1628,1080)
  context.fillText(`دفتر المحل الذكي · صفحة ${page + 1} من ${pageCount}`, 620, 1680)
  return canvas.toDataURL('image/jpeg', 0.9)
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value.slice(value.indexOf(',') + 1))
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

function joinBytes(parts: Uint8Array[]): Uint8Array {
  const length = parts.reduce((sum, part) => sum + part.length, 0)
  const result = new Uint8Array(length)
  let offset = 0
  for (const part of parts) {
    result.set(part, offset)
    offset += part.length
  }
  return result
}

export function createArabicPdf(input: PdfDocumentInput, filename: string): File {
  return renderArabicPdf(input,filename)
}

/** Customer sale receipt only. Decode locally, never request a remote image. */
export async function createArabicReceiptPdf(input: PdfDocumentInput, filename: string, logoData: string): Promise<File> {
  if (!logoData) return createArabicPdf(input,filename)
  if (!receiptLogo({...DEFAULT_PRINT_PREFERENCES,receiptLogo:logoData})) throw new Error('شعار الفاتورة غير صالح. راجع إعدادات الطباعة.')
  const logo=new Image()
  logo.src=logoData
  try { await logo.decode() } catch { throw new Error('تعذر قراءة شعار الفاتورة. راجع إعدادات الطباعة أو أزل الشعار ثم أعد المحاولة.') }
  if (!logo.naturalWidth || !logo.naturalHeight) throw new Error('أبعاد شعار الفاتورة غير صالحة.')
  return renderArabicPdf(input,filename,logo)
}

function renderArabicPdf(input: PdfDocumentInput, filename: string, logo?: HTMLImageElement): File {
  // Reserve space for customer footer without changing statement pagination.
  const rowsPerPage = input.receiptFooter ? Math.max(1,Math.min(13,Math.floor((1628-60-547-Math.max(0,input.totals.length-1)*54)/52))) : 15
  const pageCount = Math.max(1, Math.ceil(input.rows.length / rowsPerPage))
  const encoder = new TextEncoder()
  const objects: Uint8Array[] = []
  const offsets: number[] = [0]
  let currentOffset = encoder.encode('%PDF-1.4\n').length
  const addObject = (id: number, body: Uint8Array) => {
    const object = joinBytes([encoder.encode(`${id} 0 obj\n`), body, encoder.encode('\nendobj\n')])
    offsets[id] = currentOffset
    currentOffset += object.length
    objects.push(object)
  }
  const kids = Array.from({ length: pageCount }, (_, index) => `${3 + index * 3} 0 R`).join(' ')
  addObject(1, encoder.encode('<< /Type /Catalog /Pages 2 0 R >>'))
  addObject(2, encoder.encode(`<< /Type /Pages /Kids [${kids}] /Count ${pageCount} >>`))

  for (let page = 0; page < pageCount; page += 1) {
    const pageId = 3 + page * 3
    const contentId = pageId + 1
    const imageId = pageId + 2
    const pageRows = input.rows.slice(page * rowsPerPage, (page + 1) * rowsPerPage)
    const jpeg = base64ToBytes(drawPage(input, pageRows, page, pageCount, logo))
    addObject(pageId, encoder.encode(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Im0 ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>`))
    const stream = encoder.encode('q\n595 0 0 842 0 0 cm\n/Im0 Do\nQ')
    addObject(contentId, joinBytes([encoder.encode(`<< /Length ${stream.length} >>\nstream\n`), stream, encoder.encode('\nendstream')]))
    addObject(imageId, joinBytes([
      encoder.encode(`<< /Type /XObject /Subtype /Image /Width 1240 /Height 1754 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`),
      jpeg,
      encoder.encode('\nendstream'),
    ]))
  }

  const xrefOffset = currentOffset
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (let id = 1; id <= objects.length; id += 1) xref += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`
  const trailer = encoder.encode(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`)
  const bytes = joinBytes([encoder.encode('%PDF-1.4\n'), ...objects, encoder.encode(xref), trailer])
  const pdfBuffer = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(pdfBuffer).set(bytes)
  return new File([pdfBuffer], filename, { type: 'application/pdf' })
}


function downloadPdfFile(file: File): void {
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = file.name
  link.style.display = 'none'
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
export type PdfSystemShareResult = 'shared' | 'downloaded'
/** Uses the operating-system share sheet for PDF files when the browser supports it. */
export async function sharePdfViaSystem(file: File, title: string, text: string): Promise<PdfSystemShareResult> {
  let canShareFiles = false
  if (typeof navigator !== 'undefined' && typeof navigator.canShare === 'function') {
    try { canShareFiles = navigator.canShare({ files: [file] }) } catch { canShareFiles = false }
  }
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function' && canShareFiles && navigator.userActivation?.isActive !== false) {
    try {
      await navigator.share({ files: [file], title, text })
      return 'shared'
    } catch (caught) {
      // Decoding a local receipt logo may consume the transient user gesture.
      // Only fall back for a denied share; cancellation must never download.
      if (!(caught instanceof Error) || caught.name !== 'NotAllowedError') throw caught
    }
  }
  downloadPdfFile(file)
  return 'downloaded'
}

export type PdfWhatsAppShareResult = 'downloaded' | 'downloaded-popup-blocked'

export async function sharePdfViaWhatsApp(file: File, phone: string, message: string): Promise<PdfWhatsAppShareResult> {
  // Do not use the generic system share sheet: it offers destinations other than WhatsApp.
  // wa.me cannot attach a local PDF, so download it and open only the customer's WhatsApp chat;
  // the user attaches the downloaded document manually.
  downloadPdfFile(file)
  const chat = window.open(`https://wa.me/${phone}?text=${encodeURIComponent(message)}`, '_blank')
  if (!chat) return 'downloaded-popup-blocked'
  chat.opener = null
  return 'downloaded'
}
