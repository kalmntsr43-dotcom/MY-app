import type { Store } from '../domain/types'

// Presentation hints only; no product or route is restricted by these profiles.
const allCategories = ['مواد غذائية وبقالة', 'ملابس', 'أحذية', 'عطور وتجميل', 'جوالات وإلكترونيات', 'أدوات منزلية', 'إكسسوارات', 'جملة وتوزيع']
interface ActivityPresentation {
  label: string
  products: string
  productAction: string
  productHint: string
  saleHint: string
  preferredCategories: readonly string[]
}
export const activityPresentation: Record<Store['activity'], ActivityPresentation> = {
  pharmacy: { label:'صيدلية', products:'الأدوية والمنتجات', productAction:'سجّل صنفاً', productHint:'الأدوية والمستلزمات والعناية الشخصية', saleHint:'ابحث بالاسم أو المادة الفعالة أو امسح الباركود.', preferredCategories:['عطور وتجميل'] },
  grocery: { label:'بقالة وسوبرماركت', products:'المنتجات', productAction:'أدر الأصناف', productHint:'الباركود والحبة والكرتون وأسعار البضاعة', saleHint:'ابحث عن الصنف أو امسح الباركود، ثم أضفه إلى السلة.', preferredCategories:['مواد غذائية وبقالة'] },
  electronics: { label:'إلكترونيات وجوالات', products:'الأجهزة والملحقات', productAction:'أدر الأجهزة والملحقات', productHint:'الموديلات والخصائص والضمان وملحقات الجوال', saleHint:'ابحث عن الجهاز أو الملحق بالاسم أو الباركود، واختر الخيار المسجل إن وجد.', preferredCategories:['جوالات وإلكترونيات','إكسسوارات'] },
  clothing: { label:'ملابس وأحذية', products:'الملابس والأحذية', productAction:'أدر الملابس والأحذية', productHint:'المقاسات والألوان وخيارات الصنف', saleHint:'ابحث عن الملابس أو الأحذية واختر المقاس واللون المسجلين إن وجدا.', preferredCategories:['ملابس','أحذية'] },
  perfume: { label:'عطور وتجميل', products:'العطور والتجميل', productAction:'أدر العطور والتجميل', productHint:'الأحجام والتركيز والماركات وخيارات الصنف', saleHint:'ابحث عن المنتج أو امسح الباركود واختر الحجم أو الإصدار المسجل إن وجد.', preferredCategories:['عطور وتجميل'] },
  household: { label:'أدوات منزلية', products:'الأدوات المنزلية', productAction:'أدر الأدوات المنزلية', productHint:'الأحجام والخامات والسعات ووحدات البيع', saleHint:'ابحث عن الأداة أو امسح الباركود واختر الحجم أو وحدة البيع المسجلة.', preferredCategories:['أدوات منزلية'] },
  wholesale: { label:'جملة وتجزئة', products:'بضاعة الجملة والتجزئة', productAction:'أدر بضاعة الجملة والتجزئة', productHint:'أسعار الجملة والتجزئة ووحدات التعبئة', saleHint:'ابحث عن الصنف وحدد الكمية ووحدة البيع والسعر المتاح.', preferredCategories:['جملة وتوزيع'] },
  mixed: { label:'نشاط متنوع', products:'الأصناف المتنوعة', productAction:'أدر الأصناف المتنوعة', productHint:'كل أنواع البضاعة وتصنيفاتك الخاصة', saleHint:'ابحث عن أي صنف أو امسح الباركود واختر الخيار المسجل عند الحاجة.', preferredCategories:[] },
  restaurant: { label:'مطعم', products:'مكونات ومستلزمات المطعم', productAction:'أدر المكونات', productHint:'مكونات ومستلزمات المطعم', saleHint:'ابدأ طلب المطعم', preferredCategories:['مواد غذائية وبقالة','أدوات منزلية'] },
}
export function orderedProductCategories(activity: Store['activity'], current = ''): string[] {
  return [...new Set([...activityPresentation[activity].preferredCategories, ...allCategories, ...(current ? [current] : [])])]
}
