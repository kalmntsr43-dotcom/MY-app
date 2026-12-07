import { useEffect, useState } from 'react'
import { db } from '../../data/db'
import { createPurchase } from '../../domain/operations'
import { parseIntegerAmount } from '../../domain/money'
import type { Product, SaleQuantityUnit, Store, Supplier } from '../../domain/types'

interface Props { store: Store }

export function PurchasesScreen({ store }: Props) {
  const [products, setProducts] = useState<Product[]>([])
  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  const [supplierId, setSupplierId] = useState('')
  const [supplierName, setSupplierName] = useState('')
  const [supplierPhone, setSupplierPhone] = useState('')
  const [selectedId, setSelectedId] = useState('')
  const [quantity, setQuantity] = useState('1')
  const [unitCost, setUnitCost] = useState('0')
  const [unit, setUnit] = useState<SaleQuantityUnit>('piece')
  const [cashPaid, setCashPaid] = useState('')
  const [creditPaid, setCreditPaid] = useState('')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  async function reload() {
    setProducts(await db.products.where('storeId').equals(store.id).filter((item) => !item.archived).toArray())
    setSuppliers(await db.suppliers.where('storeId').equals(store.id).toArray())
  }

  useEffect(() => { void reload() }, [store.id])

  async function addSupplier() {
    setError('')
    if (!supplierName.trim()) {
      setError('يرجى إدخال اسم المورد')
      return
    }
    const timestamp = new Date().toISOString()
    await db.suppliers.put({
      id: crypto.randomUUID(),
      storeId: store.id,
      createdAt: timestamp,
      updatedAt: timestamp,
      name: supplierName.trim(),
      phone: supplierPhone.trim() || undefined,
      balance: 0,
    })
    setSupplierName('')
    setSupplierPhone('')
    await reload()
  }

  async function savePurchase() {
    setError('')
    setSuccess('')
    try {
      if (!selectedId) throw new Error('يرجى اختيار الصنف')
      const count = parseIntegerAmount(quantity)
      const cost = parseIntegerAmount(unitCost)
      const total = count * cost
      const hasSplit = cashPaid !== '' || creditPaid !== ''
      const cash = hasSplit ? (cashPaid ? parseIntegerAmount(cashPaid) : 0) : total
      const credit = hasSplit ? (creditPaid ? parseIntegerAmount(creditPaid) : 0) : 0
      await createPurchase({
        storeId: store.id,
        supplierId: supplierId || undefined,
        lines: [{ productId: selectedId, quantity: count, unit, unitCost: cost, lineTotal: total }],
        cashPaid: cash,
        creditPaid: credit,
        idempotencyKey: crypto.randomUUID(),
      })
      setSuccess('تم حفظ فاتورة الشراء وتحديث المخزون')
      setQuantity('1')
      setUnitCost('0')
      setUnit('piece')
      setCashPaid('')
      setCreditPaid('')
      await reload()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر حفظ الشراء')
    }
  }

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-6 md:px-8">
      <h1 className="text-2xl font-bold text-emerald-950 dark:text-amber-100">المشتريات والموردون</h1>

      <section className="mt-5 rounded-3xl border border-amber-200/70 bg-white p-5 dark:border-emerald-800 dark:bg-emerald-950">
        <h2 className="font-bold">إضافة مورد</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <input className="min-h-12 rounded-xl border px-3" placeholder="اسم المورد" value={supplierName} onChange={(event) => setSupplierName(event.target.value)} />
          <input className="min-h-12 rounded-xl border px-3" placeholder="رقم الهاتف" value={supplierPhone} onChange={(event) => setSupplierPhone(event.target.value)} />
          <button type="button" className="min-h-12 rounded-xl border border-emerald-300" onClick={addSupplier}>إضافة</button>
        </div>
      </section>

      <section className="mt-5 rounded-3xl border border-amber-200/70 bg-white p-5 dark:border-emerald-800 dark:bg-emerald-950">
        <h2 className="font-bold">فاتورة شراء</h2>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <select className="min-h-12 rounded-xl border px-3" value={supplierId} onChange={(event) => setSupplierId(event.target.value)}>
            <option value="">شراء نقدي من مورد غير مسجل</option>
            {suppliers.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.name} — دين {supplier.balance}</option>)}
          </select>
          <select className="min-h-12 rounded-xl border px-3" value={selectedId} onChange={(event) => {
            const product = products.find((item) => item.id === event.target.value)
            setSelectedId(event.target.value)
            if (product) {
              const defaultUnit: SaleQuantityUnit = product.unit === 'gram' ? 'kilogram' : 'piece'
              setUnit(defaultUnit)
              setUnitCost(String(product.lastKnownCost))
            }
          }}>
            <option value="">اختر الصنف</option>
            {products.map((product) => <option key={product.id} value={product.id}>{product.name} · المخزون {product.quantity}</option>)}
          </select>
          <input inputMode="numeric" className="min-h-12 rounded-xl border px-3" placeholder="الكمية" value={quantity} onChange={(event) => setQuantity(event.target.value)} />
          <select className="min-h-12 rounded-xl border px-3" value={unit} onChange={(event) => setUnit(event.target.value as SaleQuantityUnit)}>
            {products.find((item) => item.id === selectedId)?.unit === 'gram' ? (
              <>
                <option value="kilogram">كيلو</option>
                <option value="half_kilogram">نصف كيلو</option>
                <option value="quarter_kilogram">ربع كيلو</option>
                <option value="gram">جرام</option>
              </>
            ) : (
              <>
                <option value="piece">حبة</option>
                <option value="carton">كرتون</option>
              </>
            )}
          </select>
          <input inputMode="numeric" className="min-h-12 rounded-xl border px-3" placeholder="تكلفة الوحدة (ر.ي)" value={unitCost} onChange={(event) => setUnitCost(event.target.value)} />
          <input inputMode="numeric" className="min-h-12 rounded-xl border px-3" placeholder="المدفوع نقداً" value={cashPaid} onChange={(event) => setCashPaid(event.target.value)} />
          <input inputMode="numeric" className="min-h-12 rounded-xl border px-3" placeholder="الآجل للمورد" value={creditPaid} onChange={(event) => setCreditPaid(event.target.value)} />
        </div>
        {error && <p className="mt-4 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{error}</p>}
        {success && <p className="mt-4 rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{success}</p>}
        <button type="button" className="mt-5 min-h-12 rounded-2xl bg-emerald-900 px-6 font-bold text-white" onClick={savePurchase}>حفظ الشراء</button>
      </section>
    </main>
  )
}
