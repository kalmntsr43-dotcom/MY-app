import type { Role } from '../../domain/types'

interface Props {
  storeName: string
  role: Role
}

const roleLabels: Record<Role, string> = {
  owner: 'مالك المحل',
  manager: 'مدير المحل',
  cashier: 'كاشير',
}

const sections = [
  { href: '#settings-store', title: 'المحل الحالي', description: 'المحل والدور والتبديل بين المحلات', number: '01' },
  { href: '#settings-expiry', title: 'تنبيهات المخزون', description: 'مهلة تنبيه انتهاء الصلاحية', number: '02' },
  { href: '#settings-debts', title: 'رسائل الديون', description: 'نص التذكير ومعاينته قبل الاستخدام', number: '03' },
  { href: '#settings-backup', title: 'النسخ الاحتياطي', description: 'تصدير البيانات واستيرادها بحذر', number: '04' },
  { href: '#settings-storage', title: 'ثبات التخزين', description: 'تقليل احتمال حذف المتصفح للبيانات', number: '05' },
]

export function SettingsOverview({ storeName, role }: Props) {
  return (
    <nav className="mt-4 space-y-3" aria-label="التنقل داخل الإعدادات">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#dce7ee] bg-white px-4 py-3 shadow-[0_5px_18px_rgba(16,36,58,0.035)] dark:border-slate-700 dark:bg-[#0b2035]">
        <div className="min-w-0">
          <p className="text-[11px] font-bold text-slate-500">أنت تعمل في</p>
          <p className="mt-0.5 truncate text-sm font-extrabold text-[#16324F] dark:text-slate-100">{storeName}</p>
        </div>
        <span className="inline-flex min-h-9 items-center rounded-full border border-[#c9e4df] bg-[#edf8f5] px-3 text-xs font-extrabold text-[#075e57] dark:border-teal-900 dark:bg-teal-950/50 dark:text-teal-200">{roleLabels[role]}</span>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {sections.map((section) => (
          <a key={section.href} href={section.href} className="group min-h-[76px] rounded-xl sm:min-h-[94px] border border-slate-200 bg-white p-3 transition-colors duration-150 hover:border-[#9bc9c1] hover:bg-[#f7fbfa] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-teal-500/15 dark:border-slate-700 dark:bg-[#0b2035] dark:hover:border-teal-800">
            <span className="text-[10px] font-black tabular-nums text-[#0B6B65]">{section.number}</span>
            <span className="mt-1 block text-sm font-extrabold text-[#16324F] dark:text-slate-100">{section.title}</span>
            <span className="mt-1 hidden text-[11px] leading-5 text-slate-500 sm:block dark:text-slate-400">{section.description}</span>
          </a>
        ))}
      </div>

      <div className="rounded-xl border border-amber-200 bg-amber-50/90 px-4 py-3 dark:border-amber-900/70 dark:bg-amber-950/25">
        <p className="text-sm font-extrabold text-amber-950 dark:text-amber-200">إدارة الموظفين والصلاحيات لم تكتمل بعد</p>
        <p className="mt-1 text-xs leading-6 text-amber-900/90 dark:text-amber-100/80">الدور الظاهر هنا يعرّف نوع الحساب فقط، ولا يعني أن صلاحيات كل شاشة وإجراء قد فُرضت بالكامل. لا تعتمد على إخفاء الأزرار كحماية، ولا تستخدم حساب كاشير فعلياً قبل اكتمال التحقق الأمني من الخادم.</p>
      </div>
    </nav>
  )
}
