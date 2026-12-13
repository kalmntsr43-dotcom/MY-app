import type { FirstRunActivity } from './onboardingDraft'
type Group = 'التجارة العامة' | 'أنشطة متخصصة' | 'أنشطة متنوعة وأخرى'
type ActivityChoice = { value: FirstRunActivity; label: string; hint: string; group: Group; aliases: string; detail: string }
const general = 'يمكنك إضافة أصناف وتصنيفات متنوعة دون حصر بضاعتك بهذا النشاط.'
export const activityChoices: readonly ActivityChoice[] = [
  {value:'grocery',label:'بقالة وسوبرماركت',hint:'مواد غذائية وبضاعة متنوعة',group:'التجارة العامة',aliases:'بقاله سوبر ماركت مواد غذائية خضروات فواكه',detail:general},
  {value:'electronics',label:'إلكترونيات وجوالات',hint:'أجهزة وملحقات وإكسسوارات الجوال',group:'التجارة العامة',aliases:'موبايل هواتف تلفونات اكسسوارات جوالات أدوات كهربائية',detail:general},
  {value:'clothing',label:'ملابس وأحذية',hint:'مقاسات وألوان وخيارات الأصناف',group:'التجارة العامة',aliases:'أزياء حذاء احذية',detail:general},
  {value:'perfume',label:'عطور وتجميل',hint:'أحجام وتركيز وماركات',group:'التجارة العامة',aliases:'عطر مكياج مستحضرات',detail:general},
  {value:'household',label:'أدوات منزلية',hint:'مستلزمات البيت',group:'التجارة العامة',aliases:'أثاث ادوات البيت',detail:general},
  {value:'wholesale',label:'جملة وتجزئة',hint:'بيع بالكميات والمفرق',group:'التجارة العامة',aliases:'توزيع تاجر جملة مفرق',detail:general},
  {value:'restaurant',label:'مطعم',hint:'قائمة الطعام والطلبات والطاولات',group:'أنشطة متخصصة',aliases:'مطاعم كافيه مقهى',detail:'سيظهر لك قسم المطعم والطلبات وقائمة الطعام بدلاً من إظهاره للأنشطة الأخرى.'},
  {value:'pharmacy',label:'صيدلية',hint:'أدوية وتشغيلات وتتبع الصلاحية',group:'أنشطة متخصصة',aliases:'صيدليات دواء ادوية',detail:'للصيدلية كتالوج متخصص وصرف متصل بالخادم.'},
  {value:'mixed',label:'نشاط متنوع',hint:'إكسسوارات وقرطاسية وأي تجارة أخرى',group:'أنشطة متنوعة وأخرى',aliases:'اكسسوارات مكتبة مكتبات قرطاسية قطع غيار مواد بناء ألعاب هدايا مخابز حلويات أدوات كهربائية خضروات فواكه نشاط آخر',detail:'اختر نشاطاً متنوعاً لأي تجارة عامة غير مذكورة، ثم اختر تصنيفات البضاعة أو أضف تصنيفك الخاص من المنتجات. لا يضيف هذا الاختيار وظائف متخصصة جديدة.'},
]
function normalize(value: string) {
  return value.toLowerCase().normalize('NFKC').replace(/[\u064b-\u065f\u0670\u0640]/g,'').replace(/[أإآٱ]/g,'ا').replace(/ى/g,'ي').replace(/ة/g,'ه').trim()
}
export function matchesActivity(choice: ActivityChoice, query: string) {
  const haystack = normalize([choice.label,choice.hint,choice.aliases].join(' '))
  return normalize(query).split(/\s+/).every(term=>haystack.includes(term))
}
