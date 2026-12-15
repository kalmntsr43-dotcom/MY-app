// Test-only Vite entry: never part of the production application build.
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Routes, Route, Link } from 'react-router-dom'
import { db } from '../../src/data/db'
import { openCash } from '../../src/domain/operations'
import type { Store, Product } from '../../src/domain/types'
import { QuickSaleScreen } from '../../src/features/sale/QuickSaleScreen'
import { HomeDashboard } from '../../src/features/home/HomeDashboard'
import { AuthScreen } from '../../src/features/auth/AuthScreen'
import { FirstRunWizard } from '../../src/features/onboarding/FirstRunWizard'
import { ProductsScreen } from '../../src/features/products/ProductsScreen'
import { PurchasesScreen } from '../../src/features/purchases/PurchasesScreen'
import { InventoryScreen } from '../../src/features/inventory/InventoryScreen'
import { ReturnsScreen } from '../../src/features/returns/ReturnsScreen'
import { CashScreen } from '../../src/features/cash/CashScreen'
import { DebtScreen } from '../../src/features/debt/DebtScreen'
import { ReportsScreen } from '../../src/features/reports/ReportsScreen'
import { SettingsScreen } from '../../src/features/settings/SettingsScreen'
import { EmployeesScreen } from '../../src/features/employees/EmployeesScreen'
import { adenDateKey } from '../../src/domain/ledger'
import '../../src/index.css'
import { RestaurantScreen } from '../../src/features/restaurant/RestaurantScreen'
import { WorkspaceBar } from '../../src/ShopWorkspace'
import { AdminNavigator } from '../../src/features/admin/AdminNavigator'
import { StorePicker } from '../../src/components/WorkspaceBar'
import { useState } from 'react'

const businesses = ['electronics','clothing','perfume','household','wholesale','mixed'] as const
const timestamp = new Date().toISOString()
const store: Store = {
  id: 'stage3-browser', storeId: 'stage3-browser', name: 'متجر الاختبار المعزول',
  activity: 'grocery', role: 'owner', preventNegativeStock: true,
  createdAt: timestamp, updatedAt: timestamp,
}
const product: Product = {
  id: 'stage3-product', storeId: store.id, name: 'صنف المتصفح',
  unitBarcode: '987654321', quantity: 5, stockValue: 500, lastKnownCost: 100,
  unit: 'piece', unitsPerCarton: 12, retailPrice: 150, wholesalePrice: 130,
  reorderLevel: 2, archived: false, createdAt: timestamp, updatedAt: timestamp,
}
export function PreviewBar({ picker = false }: { picker?: boolean }) {
  const [current, choose] = useState(store)
  const [layout, change] = useState<'phone' | 'desktop'>('phone')
  const context = {
    account: 'owner@example.invalid', admin: false, offlineAccess: false,
    availableStores: [store, { ...store, name: 'فرع الميناء', id: 'harbour' }],
    onExit: () => { throw new Error('Preview has no login session') }, onChoose: choose,
  }
  return picker ? <StorePicker {...context} /> : (
    <div dir="rtl" className="workspace-shell" data-layout-mode={layout}>
      <WorkspaceBar {...context} store={current} section="الرئيسية" layoutMode={layout} setLayoutMode={change}
        dark={false} toggleDark={() => document.documentElement.classList.toggle('dark')} />
      <HomeDashboard store={current} />
    </div>
  )
}
async function start() {
  if (!await db.stores.get(store.id)) {
    await db.stores.put(store)
    await db.products.put(product)
    await openCash({ storeId: store.id, openingBalance: 1000, idempotencyKey: 'browser-opening' })
    const opening = {storeId:store.id,createdAt:timestamp,updatedAt:timestamp}
    await db.customers.put({...opening,id:'stage4-customer',name:'عميل الاختبار',creditLimit:500,balance:100})
    await db.suppliers.put({...opening,id:'stage4-supplier',name:'مورد الاختبار',balance:80})
    await db.debts.bulkPut([
      {...opening,id:'stage4-customer-debt',partyType:'customer',partyId:'stage4-customer',referenceId:store.id,dateKey:adenDateKey(),originalAmount:100,remainingAmount:100,settled:false},
      {...opening,id:'stage4-supplier-debt',partyType:'supplier',partyId:'stage4-supplier',referenceId:store.id,dateKey:adenDateKey(),originalAmount:80,remainingAmount:80,settled:false},
    ])
  }
  Object.assign(window, { stage3Snapshot: async () => ({
    stores: await db.stores.toArray(),
    product: await db.products.get(product.id),
    sales: await db.sales.where('storeId').equals(store.id).toArray(),
    purchases: await db.purchases.where('storeId').equals(store.id).toArray(),
    returns: await db.saleReturns.where('storeId').equals(store.id).toArray(),
    cash: await db.cashAccounts.where('storeId').equals(store.id).first(),
    movements: await db.stockMovements.where('storeId').equals(store.id).toArray(),
    expenses: await db.expenses.where('storeId').equals(store.id).toArray(),
    cashMovements: await db.cashMovements.where('storeId').equals(store.id).toArray(),
    payments: await db.payments.where('storeId').equals(store.id).toArray(),
    allocations: await db.paymentAllocations.where('storeId').equals(store.id).toArray(),
    customer: await db.customers.get('stage4-customer'),
    supplier: await db.suppliers.get('stage4-supplier'),
    closes: await db.dayCloses.where('storeId').equals(store.id).toArray(),
  }) })
  createRoot(document.getElementById('root')!).render(
    <MemoryRouter initialEntries={['/pos']}>
      <nav aria-label="مسارات الاختبار" className="flex flex-wrap gap-4 p-3">
        <Link to="/">اختبار الرئيسية</Link>
        <Link to="/products">اختبار المنتجات</Link>
        <Link to="/pos">اختبار البيع</Link>
        <Link to="/purchases">اختبار الشراء</Link>
        <Link to="/inventory">اختبار المخزون</Link>
        <Link to="/returns">اختبار المرتجع</Link>
        <Link to="/cash">اختبار الصندوق</Link>
        <Link to="/debts">اختبار الديون</Link>
        <Link to="/reports">اختبار التقارير</Link>
        <Link to="/settings">اختبار الإعدادات</Link>
        <Link to="/employees">اختبار الموظفون</Link>
        <Link to="/test-auth">اختبار الدخول</Link>
        <Link to="/test-onboarding">اختبار التهيئة</Link>
        <Link to="/test-bar">معاينة الشريط</Link>
        {businesses.map(activity => <Link key={activity} to={'/test-business/'+activity}>معاينة {activity}</Link>)}
        <Link to="/test-admin-guide">معاينة دليل الإدارة</Link>
        <Link to="/test-picker">معاينة المحلات</Link>
        <Link to="/test-restaurant">معاينة الطلبات</Link>
      </nav>
      <Routes>
        <Route path="/" element={<HomeDashboard store={store} />} />
        <Route path="/products" element={<ProductsScreen store={store} />} />
        <Route path="/pos" element={<QuickSaleScreen store={store} />} />
        <Route path="/purchases" element={<PurchasesScreen store={store} />} />
        <Route path="/inventory" element={<InventoryScreen store={store} />} />
        <Route path="/returns" element={<ReturnsScreen store={store} />} />
        <Route path="/cash" element={<CashScreen store={store} />} />
        <Route path="/debts" element={<DebtScreen store={store} />} />
        <Route path="/reports" element={<ReportsScreen store={store} />} />
        <Route path="/employees" element={<EmployeesScreen store={store} />} />
        <Route path="/settings" element={<SettingsScreen store={store} onStoreChange={() => { throw new Error("Isolated test must not change active store") }} />} />
        <Route path="/test-auth" element={<AuthScreen />} />
        <Route path="/test-bar" element={<PreviewBar />} />
        {businesses.map(activity => <Route key={activity} path={'/test-business/'+activity} element={<HomeDashboard store={{ ...store, activity }} />} />)}
        <Route path="/test-admin-guide" element={<main className="page-admin p-3" dir="rtl">
          <AdminNavigator count={0} />
          <section id="market-overview" tabIndex={-1} className="p-5">ملخص المنصة</section>
          <section id="market-store-book" tabIndex={-1} className="p-5">دليل المحلات</section>
          <section id="market-activation" tabIndex={-1} className="p-5">أكواد التفعيل</section>
          <section id="market-users" tabIndex={-1} className="p-5">حسابات المستخدمين</section>
        </main>} />
        <Route path="/test-picker" element={<PreviewBar picker />} />
        <Route path="/test-restaurant" element={<RestaurantScreen store={{ ...store, activity:'restaurant' }} />} />
        <Route path="/test-onboarding" element={<FirstRunWizard onComplete={() => { throw new Error("Unauthenticated discovery must not create a store") }} />} />
      </Routes>
    </MemoryRouter>,
  )
}
void start()
