import { NavLink } from 'react-router-dom'

type WorkflowArea = 'products' | 'purchases' | 'inventory' | 'debts' | 'cash' | 'returns' | 'reports'

const workflows: Record<WorkflowArea, Array<{ to: string; label: string }>> = {
  products: [{ to: '/pos', label: 'البيع السريع' }, { to: '/purchases', label: 'تسجيل شراء' }, { to: '/inventory', label: 'مراجعة المخزون' }],
  purchases: [{ to: '/products', label: 'دليل المنتجات' }, { to: '/inventory', label: 'متابعة المخزون' }, { to: '/debts', label: 'حساب المورد' }, { to: '/cash', label: 'حركة الصندوق' }],
  inventory: [{ to: '/products', label: 'تعديل بيانات صنف' }, { to: '/purchases', label: 'إعادة التوريد' }, { to: '/returns', label: 'المرتجعات' }],
  debts: [{ to: '/cash', label: 'الصندوق والتسديدات' }, { to: '/purchases', label: 'فواتير الموردين' }, { to: '/reports', label: 'التقارير' }],
  cash: [{ to: '/debts', label: 'حسابات العملاء والموردين' }, { to: '/purchases', label: 'المشتريات' }, { to: '/reports', label: 'التقارير المالية' }],
  returns: [{ to: '/pos', label: 'البيع السريع' }, { to: '/purchases', label: 'المشتريات' }, { to: '/inventory', label: 'المخزون' }, { to: '/cash', label: 'الصندوق' }],
  reports: [{ to: '/cash', label: 'تفاصيل الصندوق' }, { to: '/debts', label: 'تفاصيل الديون' }, { to: '/inventory', label: 'مراجعة المخزون' }],
}

export function OperationsTrail({ area }: { area: WorkflowArea }) {
  return (
    <nav className="operations-trail" aria-label="انتقالات مرتبطة بهذه المهمة">
      <span className="operations-trail-label">متابعة مرتبطة</span>
      <div className="operations-trail-links">
        {workflows[area].map((item) => (
          <NavLink key={item.to} to={item.to} className="operations-trail-link">{item.label}<span aria-hidden="true">←</span></NavLink>
        ))}
      </div>
    </nav>
  )
}
