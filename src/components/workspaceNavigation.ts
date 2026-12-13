import { BarChart3, Boxes, ChefHat, HandCoins, Home, Package, RotateCcw, Settings, ShoppingCart, Truck, Users, Wallet, ShieldCheck, Plus, ChartNoAxesCombined, BookOpen, ClipboardList, Menu, CheckCircle2 } from 'lucide-react'
import type { Store } from '../domain/types'
import { activityPresentation } from './activityPresentation'
import { canManageSuppliers, canOpenWorkspaceRoute } from '../domain/workspacePermissions'

// Shared presentation registry; the domain and route guards remain authoritative.
export const navigationIconKinds: Record<string, string> = {
  '/': 'brand', '/pos': 'sale', '/restaurant': 'kitchen', '/products': 'products',
  '/purchases': 'purchase', '/inventory': 'stock', '/returns': 'return',
  '/debts': 'credit', '/cash': 'collect', '/reports': 'menu',
  '/employees': 'menu', '/staff-invitations': 'purchase', '/settings': 'brand',
}

const navigationGroups = [
  {
    title: 'الرئيسية والبيع',
    items: [
      { to: '/', label: 'الرئيسية', mobile: 'الرئيسية', icon: Home },
      { to: '/pos', label: 'البيع السريع', mobile: 'البيع', icon: ShoppingCart, primary: true },
    ],
  },
  {
    title: 'إدارة البضاعة',
    items: [
      { to: '/products', label: 'المنتجات', mobile: 'المنتجات', icon: Package },
      { to: '/purchases', label: 'المشتريات', mobile: 'المشتريات', icon: Truck },
      { to: '/inventory', label: 'المخزون والجرد', mobile: 'المخزون', icon: Boxes },
      { to: '/returns', label: 'المرتجعات', mobile: 'المرتجعات', icon: RotateCcw },
    ],
  },
  {
    title: 'الحسابات والتقارير',
    items: [
      { to: '/debts', label: 'العملاء والديون', mobile: 'الديون', icon: HandCoins },
      { to: '/cash', label: 'الصندوق والمصروفات', mobile: 'الصندوق', icon: Wallet },
      { to: '/reports', label: 'التقارير', mobile: 'التقارير', icon: BarChart3 },
      { to: '/employees', label: 'الموظفون والأجور', mobile: 'الموظفون', icon: Users },
      { to: '/settings', label: 'إعدادات المحل', mobile: 'الإعدادات', icon: Settings },
      { to: '/staff-invitations', label: 'دعوات الانضمام', mobile: 'الدعوات', icon: Users },
    ],
  },
]

export function getWorkspaceNavigation(store: Pick<Store, 'activity' | 'role'> | undefined | null, isAdmin: boolean, offlineAccess: boolean) {
    const groups = navigationGroups.map((group) => ({
      ...group,
      title: store?.activity === 'restaurant' && group.title === 'إدارة البضاعة' ? 'مخزون ومستلزمات المطعم' : store?.activity === 'restaurant' && group.title === 'الرئيسية والبيع' ? 'إدارة المطعم' : group.title,
      items: group.items
        .filter((item) => item.to !== '/restaurant' &&
          !(store?.role === 'cashier' && item.to === '/') &&
          !(offlineAccess && (item.to === '/settings' || item.to === '/employees' || item.to === '/staff-invitations')) &&
          (!store || canOpenWorkspaceRoute(store.role,item.to)))
        .map((item) => store?.activity === 'pharmacy' && item.to === '/inventory'
          ? { ...item, label: 'التشغيلات والصلاحية والجرد', mobile: 'التشغيلات' }
          : store?.activity === 'restaurant'
          ? { ...item, ...(item.to === '/' ? { label: 'الرئيسية', mobile: 'الرئيسية', icon: Home } : item.to === '/pos' ? { label: 'المطعم والطلبات', mobile: 'الطلبات', icon: ChefHat } : item.to === '/products' ? { label: 'مكونات ومستلزمات المطعم', mobile: 'المكونات' } : item.to === '/purchases' ? { label: 'مشتريات المطعم' } : item.to === '/settings' ? { label: 'إعدادات المطعم' } : {}) }
          : store && item.to === '/products' ? { ...item, label: activityPresentation[store.activity].products } : item),
    }))
    const nonempty = groups.filter(group => group.items.length > 0)
    return isAdmin
      ? [...nonempty, { title: 'إدارة التطبيق', items: [{ to: '/admin', label: 'إدارة النظام', mobile: 'الإدارة', icon: ShieldCheck }] }]
      : nonempty

}

export function getMobilePrimary(store: Pick<Store, 'role'> | undefined | null) {
  // Keep debts and cash at hand in both activities. Invitations remain in More.
  return store?.role === 'cashier' ? ['/pos', '/debts'] : ['/', '/pos', '/debts', '/cash']
}

export function dailyActions(store: Pick<Store, 'activity' | 'role'>) {
  const restaurant = store.activity === 'restaurant'
  const profile = activityPresentation[store.activity]
  return [
    { id: 'sale', route: '/pos', to: '/pos', title: restaurant ? 'طلب جديد' : 'بيع جديد', detail: restaurant ? profile.saleHint : store.activity === 'grocery' ? 'سجّل بيعاً جديداً' : profile.saleHint, icon: restaurant ? ClipboardList : ShoppingCart },
    { id: 'collect', route: '/debts', to: '/debts#collect-payment', title: 'تحصيل دين', detail: 'استلام مبلغ من عميل', icon: HandCoins },
    ...(canManageSuppliers(store.role) ? [
      { id: 'debt', route: '/debts', to: '/debts#opening-debt', title: 'إضافة دين', detail: 'تسجيل رصيد بلا فاتورة', icon: Plus },
    ] : []),
    { id: 'expense', route: '/cash', to: '/cash#record-expense', title: 'تسجيل مصروف', detail: 'أدخل مبلغاً خرج من الصندوق', icon: Wallet },
    { id: 'purchase', route: '/purchases', to: '/purchases#purchase-items', title: 'تسجيل شراء', detail: 'أدخل فاتورة توريد جديدة', icon: Truck },
    { id: 'return', route: '/returns', to: '/returns#record-return', title: 'تسجيل مرتجع', detail: 'اختر الفاتورة والصنف المرتجع', icon: RotateCcw },
    { id: 'close', route: '/cash', to: '/cash#close-day', title: 'إقفال اليوم', detail: 'طابق النقد وأنهِ اليوم', icon: CheckCircle2 },
    { id: 'stock', route: '/inventory', to: '/inventory', title: 'المخزون', detail: 'الكميات والنواقص والجرد', icon: Boxes },
    { id: 'products', route: '/products', to: '/products', title: profile.productAction, detail: profile.productHint, icon: Package },
    ...(!restaurant ? [{ id: 'credit', route: '/pos', to: '/pos?payment=credit', title: 'بيع آجل', detail: 'أضف قيمة البيع على حساب العميل', icon: BookOpen }] : [
      { id: 'kitchen', route: '/pos', to: '/pos?view=kitchen', title: 'تابع المطبخ', detail: 'راجع الطلبات المفتوحة وحالتها', icon: ChefHat },
      ...((store.role === 'owner' || store.role === 'manager') ? [{ id: 'menu', route: '/pos', to: '/pos?view=menu', title: 'أدر قائمة الطعام', detail: 'الأطباق والحصص والإضافات', icon: Menu }] : []),
    ]),
    { id: 'reports', route: '/reports', to: '/reports', title: 'التقارير', detail: 'المبيعات والأرباح والمصروفات', icon: ChartNoAxesCombined },
  ].filter(action => canOpenWorkspaceRoute(store.role, action.route))
}
