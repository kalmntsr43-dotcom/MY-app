// Existing attempt keys are recovery receipts, not confirmed orders or an offline queue.
import type { Role } from '../../domain/types'
import { calculateOrderTotal, calculateRestaurantLineTotal, type RestaurantMenuItem, type RestaurantOrderLine } from '../../domain/restaurantOrders'
export interface RestaurantActor { userId: string; role: Role }
export interface RestaurantAttempt { key: string; fingerprint: string; actorScope?: RestaurantActor }
export interface SettlementAttempt { orderId: string; dateKey: string; cashPaid: number; customerId?: string; actorScope: RestaurantActor }

export function resolveRestaurantAttempt(online: boolean, fingerprint: string, pending: RestaurantAttempt | null, createKey: () => string): RestaurantAttempt {
  if (!online) throw new Error('تسجيل الطلب يحتاج إلى الإنترنت. السلة غير مؤكدة ولم تُسجل في المطعم.')
  if (pending && pending.fingerprint !== fingerprint) throw new Error('يوجد طلب سابق غير مؤكد. استعد تفاصيله الأصلية وأعد إرساله قبل تسجيل طلب جديد.')
  return pending ?? { key: createKey(), fingerprint }
}

export function checkRestaurantActor(expected: RestaurantActor | undefined, actual?: RestaurantActor): asserts expected is RestaurantActor {
  if (!expected?.userId || !['owner','manager','cashier'].includes(expected.role) ||
    (actual ? actual.userId !== expected.userId || actual.role !== expected.role : expected.role !== 'owner'))
    throw new Error('تعذر التحقق من هوية وصلاحية العملية المعلقة.')
}

export function readRestaurantAttempt(raw: string | null, actor: RestaurantActor | undefined): RestaurantAttempt | null {
  if (raw === null) return null
  const value = JSON.parse(raw) as RestaurantAttempt
  if (!value || typeof value.key !== 'string' || !value.key || typeof value.fingerprint !== 'string') throw new Error('بيانات الطلب المعلق غير صالحة.')
  checkRestaurantActor(actor,value.actorScope)
  const draft = JSON.parse(value.fingerprint)
  if (!draft || !Array.isArray(draft.lines) || !draft.lines.length) throw new Error('بيانات الطلب المعلق غير صالحة.')
  return value
}

export function prepareRestaurantAttempt(fingerprint: string, pending: RestaurantAttempt | null, actor: RestaurantActor | undefined, createKey: () => string): RestaurantAttempt {
  if (!actor) throw new Error('هوية المستخدم غير متاحة.')
  checkRestaurantActor(actor,pending?.actorScope ?? (pending ? undefined : actor))
  return {...resolveRestaurantAttempt(true,fingerprint,pending,createKey), actorScope: actor}
}

export function readSettlementAttempt(raw: string | null, actor: RestaurantActor | undefined): SettlementAttempt | null {
  if (raw === null) return null
  const value = JSON.parse(raw) as SettlementAttempt
  if (!value || !value.actorScope || typeof value.orderId !== 'string' || !value.orderId || !/^\d{4}-\d{2}-\d{2}$/.test(value.dateKey) || !Number.isSafeInteger(value.cashPaid) || value.cashPaid < 0 || (value.customerId !== undefined && typeof value.customerId !== 'string')) throw new Error('بيانات التحصيل المعلق غير صالحة.')
  checkRestaurantActor(actor,value.actorScope)
  return value
}

export function prepareSettlementAttempt(next: SettlementAttempt, pending: SettlementAttempt | null): SettlementAttempt {
  checkRestaurantActor(next.actorScope,pending?.actorScope ?? next.actorScope)
  if (pending && (pending.orderId !== next.orderId || pending.cashPaid !== next.cashPaid || pending.customerId !== next.customerId))
    throw new Error('استعد التحصيل المعلق بتفاصيله الأصلية قبل بدء تحصيل آخر.')
  return pending ?? next
}

export async function withRestaurantAttemptLock<T>(key: string, operation: () => Promise<T>): Promise<T> {
  if (!navigator.locks) throw new Error('لا تتوفر حماية العمليات المتزامنة في هذا المتصفح.')
  return navigator.locks.request('restaurant-attempt:' + key, operation)
}

/** Reprice only the same item, portion, quantity and add-on identities. No replacements. */
export function repriceRestaurantLines(lines: RestaurantOrderLine[], menu: RestaurantMenuItem[]): RestaurantOrderLine[] {
  calculateOrderTotal(lines)
  const repriced = lines.map(line=>{
    const item=menu.find(item=>item.active && item.id===line.menuItemId)
    const portion=item?.portions.find(portion=>portion.id===line.portionId)
    if (!item || !portion) throw new Error('صنف أو حصة لم تعد متاحة. احتفظ بالطلب الأصلي للمراجعة.')
    const addons=line.addons.map(addon=>{
      const current=item.addons.find(current=>current.id===addon.addonId)
      if (!current) throw new Error('إضافة لم تعد متاحة. احتفظ بالطلب الأصلي للمراجعة.')
      return {...addon,unitPriceYer:current.priceYer}
    })
    return {...line,unitPriceYer:portion.priceYer,addons,lineTotalYer:calculateRestaurantLineTotal(portion.priceYer,line.quantity,addons.map(a=>({priceYer:a.unitPriceYer})))}
  })
  calculateOrderTotal(repriced)
  return repriced
}

/** Restore the stored payload for display, using the original total validator.
 * It never sends a request, generates a key, or changes prices. */
export function decodeRestaurantDraft(attempt: RestaurantAttempt) {
  const draft = JSON.parse(attempt.fingerprint)
  if (!Array.isArray(draft.lines) || draft.lines.length === 0) throw new Error('invalid draft')
  calculateOrderTotal(draft.lines)
  return {
    lines: draft.lines as RestaurantOrderLine[],
    customerLabel: typeof draft.customerLabel === 'string' ? draft.customerLabel : '',
    tableLabel: typeof draft.tableLabel === 'string' ? draft.tableLabel : '',
    note: typeof draft.note === 'string' ? draft.note : '',
  }
}

// PostgREST failures are often plain objects, not Error instances. Classify only
// known codes and safe domain markers; never expose raw database details or tokens.
export function restaurantFailureMessage(caught: unknown, fallback: string): string {
  if (!caught || typeof caught !== 'object') return fallback
  const value = caught as { code?: unknown; message?: unknown; name?: unknown }
  const code = typeof value.code === 'string' ? value.code : ''
  const message = typeof value.message === 'string' ? value.message : ''
  if (code === 'PGRST202' || code === '42883') return 'وظيفة المطعم المطلوبة غير متاحة على الخادم. يلزم التحقق من توافق نسخة التطبيق مع قاعدة البيانات. (' + code + ')'
  if (code === '42501' || code === 'PGRST301' || code === 'PGRST303') return 'رفض الخادم صلاحية العملية أو جلسة الحساب. تحقق من المحل والحساب المفتوح. (' + code + ')'
  if (code === '23503' || code === '23505' || code === '23514' || code === '23502') return 'رفض الخادم العملية بسبب عدم تطابق البيانات أو وجود تعارض. يلزم مراجعة الطلب وبيانات القائمة. (' + code + ')'
  if (code === '40001' || code === '40P01') return 'حدث تعارض أثناء تنفيذ العملية. راجع الحالة قبل إعادة المحاولة الأصلية. (' + code + ')'
  if (message === 'restaurant_settlement_date_invalid') return 'تاريخ التحصيل يجب أن يكون بين تاريخ إنشاء الطلب واليوم الحالي.'
  if (message === 'party_balance_does_not_match_debt_ledger' || message === 'restaurant_invoice_debt_mismatch') return 'رصيد العميل أو سجل تسديد الفاتورة غير متطابق. راجع الحساب قبل التحصيل أو الاسترداد.'
  if (message === 'restaurant_cash_balance_out_of_safe_range' || message === 'restaurant_total_out_of_safe_range' || message === 'restaurant_refund_amount_invalid') return 'قيمة العملية أو رصيد الصندوق غير صالح حسابياً. لم تُسجّل العملية.'
  if (message === 'restaurant_order_price_conflict_uncommitted') return 'تغيرت أسعار القائمة. لم يُنشأ الطلب؛ راجع الأسعار قبل الإرسال.'
  if (/failed to fetch|networkerror|network request failed|load failed|fetch failed|aborterror/i.test(message) || value.name === 'AbortError') return 'تعذر الاتصال بخادم المطعم أو انقطع الرد. لا يمكن تأكيد نتيجة العملية الآن؛ تحقق من الاتصال وحالة المحاولة الأصلية.'
  if (caught instanceof Error && !code) return caught.message || fallback
  return /^[0-9A-Z]{5,10}$/.test(code) ? fallback + ' (رمز الخادم: ' + code + ')' : fallback
}
