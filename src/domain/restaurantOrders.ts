export type RestaurantOrderStatus = 'new' | 'preparing' | 'ready' | 'delivered' | 'cancelled'

export interface RestaurantPortion {
  id: string
  label: string
  priceYer: number
}

export interface RestaurantAddon {
  id: string
  label: string
  priceYer: number
}

export interface RestaurantMenuItem {
  id: string
  name: string
  category: string
  portions: RestaurantPortion[]
  addons: RestaurantAddon[]
  active: boolean
  createdAt: string
  updatedAt: string
}

export interface RestaurantOrderAddon {
  addonId: string
  labelSnapshot: string
  unitPriceYer: number
}

export interface RestaurantOrderLine {
  id: string
  menuItemId: string
  itemNameSnapshot: string
  portionId: string
  portionLabelSnapshot: string
  quantity: number
  unitPriceYer: number
  addons: RestaurantOrderAddon[]
  lineTotalYer: number
}

export interface RestaurantOrder {
  id: string
  orderNumber: number
  createdAt: string
  updatedAt: string
  customerLabel?: string
  tableLabel?: string
  note?: string
  status: RestaurantOrderStatus
  lines: RestaurantOrderLine[]
  totalYer: number
}

export interface RestaurantWorkspaceData {
  version: 1
  nextOrderNumber: number
  menuItems: RestaurantMenuItem[]
  orders: RestaurantOrder[]
}

export const emptyRestaurantWorkspace = (): RestaurantWorkspaceData => ({
  version: 1,
  nextOrderNumber: 1,
  menuItems: [],
  orders: [],
})

export function parseRestaurantPrice(value: string): number {
  const normalized = value.trim().replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit))).replace(/[٬,]/g, '')
  if (!/^\d+$/.test(normalized)) throw new Error('أدخل سعراً صحيحاً بالريال اليمني.')
  const amount = Number(normalized)
  if (!Number.isSafeInteger(amount) || amount < 0) throw new Error('السعر خارج النطاق المسموح.')
  return amount
}

export function calculateRestaurantLineTotal(
  unitPriceYer: number,
  quantity: number,
  addons: Array<{ priceYer: number }>,
): number {
  if (!Number.isSafeInteger(unitPriceYer) || unitPriceYer < 0 ||
      !Number.isSafeInteger(quantity) || quantity < 1 ||
      addons.some((addon) => !Number.isSafeInteger(addon.priceYer) || addon.priceYer < 0)) {
    throw new Error('بيانات الطلب أو السعر غير صالحة.')
  }
  const unitTotal = unitPriceYer + addons.reduce((sum, addon) => sum + addon.priceYer, 0)
  const total = unitTotal * quantity
  if (!Number.isSafeInteger(unitTotal) || !Number.isSafeInteger(total)) throw new Error('إجمالي الطلب يتجاوز الحد الحسابي الآمن.')
  return total
}

export function createRestaurantOrder(
  workspace: RestaurantWorkspaceData,
  input: Omit<RestaurantOrder, 'id' | 'orderNumber' | 'createdAt' | 'updatedAt' | 'status' | 'totalYer'>,
  now = new Date().toISOString(),
): RestaurantWorkspaceData {
  if (input.lines.length === 0) throw new Error('أضف صنفاً واحداً على الأقل إلى الطلب.')
  const total = input.lines.reduce((sum, line) => {
    if (!Number.isSafeInteger(line.lineTotalYer) || line.lineTotalYer < 0) throw new Error('يوجد سطر طلب بمبلغ غير صالح.')
    const next = sum + line.lineTotalYer
    if (!Number.isSafeInteger(next)) throw new Error('إجمالي الطلب يتجاوز الحد الحسابي الآمن.')
    return next
  }, 0)
  const order: RestaurantOrder = {
    ...input,
    id: crypto.randomUUID(),
    orderNumber: workspace.nextOrderNumber,
    createdAt: now,
    updatedAt: now,
    status: 'new',
    totalYer: total,
  }
  return {
    ...workspace,
    nextOrderNumber: workspace.nextOrderNumber + 1,
    orders: [order, ...workspace.orders],
  }
}

export function updateRestaurantOrderStatus(
  workspace: RestaurantWorkspaceData,
  orderId: string,
  status: RestaurantOrderStatus,
  now = new Date().toISOString(),
): RestaurantWorkspaceData {
  const order = workspace.orders.find((item) => item.id === orderId)
  if (!order) throw new Error('الطلب غير موجود.')
  const allowed: Record<RestaurantOrderStatus, RestaurantOrderStatus[]> = {
    new: ['preparing', 'cancelled'],
    preparing: ['ready', 'cancelled'],
    ready: ['delivered', 'cancelled'],
    delivered: [],
    cancelled: [],
  }
  if (!allowed[order.status].includes(status)) throw new Error('لا يمكن تغيير حالة الطلب بهذا الانتقال.')
  return {
    ...workspace,
    orders: workspace.orders.map((item) => item.id === orderId ? { ...item, status, updatedAt: now } : item),
  }
}

export function validateRestaurantMenuItem(item: RestaurantMenuItem): void {
  if (!item.name.trim() || !item.category.trim()) throw new Error('اسم الصنف والقسم مطلوبان.')
  if (item.portions.length === 0) throw new Error('أضف حجماً واحداً على الأقل للصنف.')
  const portionIds = new Set<string>()
  for (const portion of item.portions) {
    if (!portion.label.trim() || !Number.isSafeInteger(portion.priceYer) || portion.priceYer < 0 || portionIds.has(portion.id)) {
      throw new Error('راجع أسماء وأسعار أحجام الحصص.')
    }
    portionIds.add(portion.id)
  }
  const addonIds = new Set<string>()
  for (const addon of item.addons) {
    if (!addon.label.trim() || !Number.isSafeInteger(addon.priceYer) || addon.priceYer < 0 || addonIds.has(addon.id)) {
      throw new Error('راجع أسماء وأسعار الإضافات.')
    }
    addonIds.add(addon.id)
  }
}

export function readRestaurantWorkspace(storeId: string): RestaurantWorkspaceData {
  try {
    const raw = localStorage.getItem(`daftar-restaurant-v1:${storeId}`)
    if (!raw) return emptyRestaurantWorkspace()
    const parsed = JSON.parse(raw) as RestaurantWorkspaceData
    if (parsed.version !== 1 || !Array.isArray(parsed.menuItems) || !Array.isArray(parsed.orders) ||
        !Number.isSafeInteger(parsed.nextOrderNumber) || parsed.nextOrderNumber < 1) {
      return emptyRestaurantWorkspace()
    }
    return parsed
  } catch {
    return emptyRestaurantWorkspace()
  }
}

export function writeRestaurantWorkspace(storeId: string, workspace: RestaurantWorkspaceData): void {
  try {
    localStorage.setItem(`daftar-restaurant-v1:${storeId}`, JSON.stringify(workspace))
  } catch {
    throw new Error('تعذر حفظ بيانات المطعم على هذا الجهاز؛ تحقق من مساحة التخزين.')
  }
}
