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
  saleId?: string
  saleStatus?: 'confirmed' | 'cancelled'
  cashPaid?: number
  creditPaid?: number
  customerId?: string
  refundAmount?: number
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
  const normalized = value.trim()
    .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    .replace(/[٬,]/g, '')
  if (!/^\d+$/.test(normalized)) throw new Error('أدخل سعراً صحيحاً بالريال اليمني.')
  const amount = Number(normalized)
  if (!Number.isSafeInteger(amount) || amount < 0) throw new Error('السعر خارج النطاق المسموح.')
  return amount
}

export function parseRestaurantQuantity(value: string): number {
  const normalized = value.trim().replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
  if (!/^\d+$/.test(normalized)) throw new Error('أدخل كمية صحيحة من 1 إلى 999.')
  const quantity = Number(normalized)
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 999) {
    throw new Error('أدخل كمية صحيحة من 1 إلى 999.')
  }
  return quantity
}

export function calculateRestaurantLineTotal(
  unitPriceYer: number,
  quantity: number,
  addons: Array<{ priceYer: number }>,
): number {
  if (!Number.isSafeInteger(unitPriceYer) || unitPriceYer < 0 ||
      !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 999 ||
      addons.some((addon) => !Number.isSafeInteger(addon.priceYer) || addon.priceYer < 0)) {
    throw new Error('بيانات الطلب أو السعر غير صالحة.')
  }
  const addonTotal = addons.reduce((sum, addon) => {
    const next = sum + addon.priceYer
    if (!Number.isSafeInteger(next)) throw new Error('إجمالي الإضافات يتجاوز الحد الحسابي الآمن.')
    return next
  }, 0)
  const unitTotal = unitPriceYer + addonTotal
  const total = unitTotal * quantity
  if (!Number.isSafeInteger(unitTotal) || !Number.isSafeInteger(total)) {
    throw new Error('إجمالي الطلب يتجاوز الحد الحسابي الآمن.')
  }
  return total
}

export function calculateOrderTotal(lines: RestaurantOrderLine[]): number {
  if (lines.length === 0) throw new Error('أضف صنفاً واحداً على الأقل إلى الطلب.')
  const lineIds = new Set<string>()
  return lines.reduce((sum, line) => {
    if (!line.id || lineIds.has(line.id)) throw new Error('يوجد سطر طلب بمعرّف مفقود أو مكرر.')
    lineIds.add(line.id)
    if (!line.menuItemId || !line.itemNameSnapshot.trim() || !line.portionId ||
        !line.portionLabelSnapshot.trim() || !Array.isArray(line.addons)) {
      throw new Error('تفاصيل أحد أسطر الطلب غير مكتملة.')
    }
    const addonIds = new Set<string>()
    for (const addon of line.addons) {
      if (!addon.addonId || addonIds.has(addon.addonId) || !addon.labelSnapshot.trim()) {
        throw new Error('تفاصيل إحدى إضافات الطلب غير صالحة.')
      }
      addonIds.add(addon.addonId)
    }
    const expectedLineTotal = calculateRestaurantLineTotal(
      line.unitPriceYer,
      line.quantity,
      line.addons.map((addon) => ({ priceYer: addon.unitPriceYer })),
    )
    if (line.lineTotalYer !== expectedLineTotal) {
      throw new Error('إجمالي أحد أسطر الطلب لا يطابق سعر الحصة والإضافات والكمية.')
    }
    const next = sum + expectedLineTotal
    if (!Number.isSafeInteger(next)) throw new Error('إجمالي الطلب يتجاوز الحد الحسابي الآمن.')
    return next
  }, 0)
}

export function createRestaurantOrder(
  workspace: RestaurantWorkspaceData,
  input: Omit<RestaurantOrder, 'id' | 'orderNumber' | 'createdAt' | 'updatedAt' | 'status' | 'totalYer'>,
  now = new Date().toISOString(),
): RestaurantWorkspaceData {
  if (!Number.isSafeInteger(workspace.nextOrderNumber) || workspace.nextOrderNumber < 1 ||
      workspace.nextOrderNumber >= Number.MAX_SAFE_INTEGER) {
    throw new Error('تعذر إنشاء رقم آمن للطلب التالي.')
  }
  const total = calculateOrderTotal(input.lines)
  const order: RestaurantOrder = {
    ...input,
    lines: input.lines.map((line) => ({ ...line, addons: line.addons.map((addon) => ({ ...addon })) })),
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
  if (!Object.prototype.hasOwnProperty.call(allowed, order.status) ||
      !allowed[order.status].includes(status)) {
    throw new Error('لا يمكن تغيير حالة الطلب بهذا الانتقال.')
  }
  return {
    ...workspace,
    orders: workspace.orders.map((item) => item.id === orderId ? { ...item, status, updatedAt: now } : item),
  }
}

export function validateRestaurantMenuItem(item: RestaurantMenuItem): void {
  if (!item.id || !item.name.trim() || !item.category.trim()) throw new Error('اسم الصنف والقسم مطلوبان.')
  if (!Array.isArray(item.portions) || item.portions.length === 0) throw new Error('أضف حجماً واحداً على الأقل للصنف.')
  const portionIds = new Set<string>()
  for (const portion of item.portions) {
    if (!portion.id || !portion.label.trim() || !Number.isSafeInteger(portion.priceYer) ||
        portion.priceYer < 0 || portionIds.has(portion.id)) {
      throw new Error('راجع أسماء ومعرّفات وأسعار أحجام الحصص.')
    }
    portionIds.add(portion.id)
  }
  if (!Array.isArray(item.addons)) throw new Error('قائمة الإضافات غير صالحة.')
  const addonIds = new Set<string>()
  for (const addon of item.addons) {
    if (!addon.id || !addon.label.trim() || !Number.isSafeInteger(addon.priceYer) ||
        addon.priceYer < 0 || addonIds.has(addon.id)) {
      throw new Error('راجع أسماء ومعرّفات وأسعار الإضافات.')
    }
    addonIds.add(addon.id)
  }
}

export function validateRestaurantWorkspaceData(data: RestaurantWorkspaceData): void {
  if (data.version !== 1 || !Number.isSafeInteger(data.nextOrderNumber) || data.nextOrderNumber < 1 ||
      !Array.isArray(data.menuItems) || !Array.isArray(data.orders)) {
    throw new Error('بنية بيانات المطعم غير صالحة.')
  }
  const menuIds = new Set<string>()
  for (const item of data.menuItems) {
    validateRestaurantMenuItem(item)
    if (menuIds.has(item.id)) throw new Error('يوجد صنف مكرر في قائمة المطعم.')
    menuIds.add(item.id)
  }
  const orderIds = new Set<string>()
  const orderNumbers = new Set<number>()
  let maximumOrderNumber = 0
  const validStatuses = new Set<RestaurantOrderStatus>(['new', 'preparing', 'ready', 'delivered', 'cancelled'])
  for (const order of data.orders) {
    if (!order.id || orderIds.has(order.id) ||
        !Number.isSafeInteger(order.orderNumber) || order.orderNumber < 1 ||
        orderNumbers.has(order.orderNumber) ||
        typeof order.createdAt !== 'string' || typeof order.updatedAt !== 'string' ||
        !validStatuses.has(order.status) ||
        !Number.isSafeInteger(order.totalYer) || order.totalYer < 0) {
      throw new Error('يوجد طلب محفوظ بمعرّفات أو حالة أو مبالغ غير صالحة.')
    }
    const calculatedTotal = calculateOrderTotal(order.lines)
    if (calculatedTotal !== order.totalYer) throw new Error('إجمالي طلب محفوظ لا يطابق تفاصيل أسطره.')
    orderIds.add(order.id)
    orderNumbers.add(order.orderNumber)
    maximumOrderNumber = Math.max(maximumOrderNumber, order.orderNumber)
  }
  if (data.nextOrderNumber <= maximumOrderNumber) {
    throw new Error('رقم الطلب التالي غير متسق مع الطلبات المحفوظة.')
  }
}

export function readRestaurantWorkspace(storeId: string): RestaurantWorkspaceData {
  if (!storeId.trim()) throw new Error('معرّف المحل غير صالح.')
  let raw: string | null
  try {
    raw = localStorage.getItem(`daftar-restaurant-v1:${storeId}`)
  } catch {
    throw new Error('تعذرت قراءة بيانات المطعم من تخزين هذا الجهاز.')
  }
  if (raw === null) return emptyRestaurantWorkspace()

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error('بيانات المطعم المحفوظة غير قابلة للقراءة. لم نحذفها أو نستبدلها؛ يلزم استردادها.')
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('بنية بيانات المطعم غير صالحة. احتفظنا بالبيانات الأصلية ولم نستبدلها.')
  }
  const data = parsed as RestaurantWorkspaceData
  try {
    validateRestaurantWorkspaceData(data)
  } catch {
    throw new Error('بيانات المطعم المحفوظة غير مكتملة أو غير متسقة. احتفظنا بالبيانات الأصلية ولم نستبدلها.')
  }
  return data
}

export function writeRestaurantWorkspace(storeId: string, workspace: RestaurantWorkspaceData): void {
  if (!storeId.trim()) throw new Error('معرّف المحل غير صالح.')
  validateRestaurantWorkspaceData(workspace)
  try {
    localStorage.setItem(`daftar-restaurant-v1:${storeId}`, JSON.stringify(workspace))
  } catch {
    throw new Error('تعذر حفظ بيانات المطعم على هذا الجهاز؛ تحقق من مساحة التخزين.')
  }
}

/** True when an earlier local-only restaurant workspace exists and must not be silently discarded. */
export function hasLegacyRestaurantWorkspace(storeId: string): boolean {
  if (!storeId.trim()) return false
  try {
    return localStorage.getItem(`daftar-restaurant-v1:${storeId}`) !== null
  } catch {
    return false
  }
}
