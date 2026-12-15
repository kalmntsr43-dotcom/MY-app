import { SectionJump } from '../../components/SectionJump'
import { StoreMark } from '../../components/StoreMark'

export function AdminNavigator({ count }: { count?: number }) {
  return <>
    <header className="market-platform-title">
      <StoreMark />
      <div>
        <p>إدارة الاشتراكات والصلاحيات</p>
        <h1>إدارة حسابات التطبيق</h1>
        <p>{count === undefined ? 'عدد الحسابات غير متاح حالياً' : `${count.toLocaleString('en-US')} حساب في الصفحة`}</p>
      </div>
    </header>
    <nav className="market-platform-links" aria-label="أقسام إدارة النظام">
      <SectionJump target="market-overview">ملخص المنصة</SectionJump>
      <SectionJump target="market-store-book">دليل المحلات</SectionJump>
      <SectionJump target="market-activation">أكواد التفعيل</SectionJump>
      <SectionJump target="market-users">حسابات المستخدمين</SectionJump>
    </nav>
  </>
}
