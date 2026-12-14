export function normalizeSupplierInvoiceReference(reference:string):string {
  return reference.normalize('NFKC').trim().toLowerCase().replace(/[٠-٩۰-۹]/g,d=>String(d.charCodeAt(0)-(d.charCodeAt(0)>=0x6f0?0x6f0:0x660)))
}
