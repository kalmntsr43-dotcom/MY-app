// Existing attempt keys are recovery receipts, not confirmed orders or an offline queue.
export interface RestaurantAttempt { key: string; fingerprint: string }

export function resolveRestaurantAttempt(online: boolean, fingerprint: string, pending: RestaurantAttempt | null, createKey: () => string): RestaurantAttempt {
  if (!online) throw new Error('تسجيل الطلب يحتاج إلى الإنترنت. السلة غير مؤكدة ولم تُسجل في المطعم.')
  if (pending && pending.fingerprint !== fingerprint) throw new Error('يوجد طلب سابق غير مؤكد. استعد تفاصيله الأصلية وأعد إرساله قبل تسجيل طلب جديد.')
  return pending ?? { key: createKey(), fingerprint }
}
