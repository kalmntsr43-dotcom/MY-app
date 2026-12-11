import { getSupabaseClient } from '../supabaseClient'
import type {
  RestaurantAddon,
  RestaurantMenuItem,
  RestaurantOrder,
  RestaurantOrderAddon,
  RestaurantOrderLine,
  RestaurantOrderStatus,
  RestaurantPortion,
  RestaurantWorkspaceData,
} from '../domain/restaurantOrders'
import { emptyRestaurantWorkspace } from '../domain/restaurantOrders'

type Row = Record<string, unknown>

function asRows(value: unknown, label: string): Row[] {
  if (!Array.isArray(value)) throw new Error(`بيانات ${label} من الخادم غير صالحة.`)
  return value as Row[]
}
function asText(value: unknown, label: string): string {
  if (typeof value !== 'string') throw new Error(`قيمة ${label} من الخادم غير صالحة.`)
  return value
}
function asNumber(value: unknown, label: string): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  if (!Number.isSafeInteger(parsed) || parsed < 0) throw new Error(`قيمة ${label} من الخادم غير صالحة.`)
  return parsed
}
function asBoolean(value: unknown): boolean { return value === true }

export async function loadRestaurantWorkspace(storeId: string): Promise<RestaurantWorkspaceData> {
  const client = getSupabaseClient()
  const [itemsResult, portionsResult, addonsResult, ordersResult, linesResult, lineAddonsResult] = await Promise.all([
    client.from('restaurant_menu_items').select('*').eq('store_id', storeId).order('created_at', { ascending: false }),
    client.from('restaurant_portions').select('*').eq('store_id', storeId).eq('active', true).order('sort_order'),
    client.from('restaurant_addons').select('*').eq('store_id', storeId).eq('active', true).order('sort_order'),
    client.from('restaurant_orders').select('*').eq('store_id', storeId).order('created_at', { ascending: false }).limit(500),
    client.from('restaurant_order_lines').select('*').eq('store_id', storeId),
    client.from('restaurant_order_line_addons').select('*').eq('store_id', storeId),
  ])
  for (const result of [itemsResult, portionsResult, addonsResult, ordersResult, linesResult, lineAddonsResult]) {
    if (result.error) throw result.error
  }
  const portionsByItem = new Map<string, RestaurantPortion[]>()
  for (const row of asRows(portionsResult.data, 'الحصص')) {
    const itemId = asText(row.menu_item_id, 'معرّف الصنف')
    const list = portionsByItem.get(itemId) ?? []
    list.push({ id: asText(row.id, 'الحصة'), label: asText(row.label, 'اسم الحصة'), priceYer: asNumber(row.price_yer, 'سعر الحصة') })
    portionsByItem.set(itemId, list)
  }
  const addonsByItem = new Map<string, RestaurantAddon[]>()
  for (const row of asRows(addonsResult.data, 'الإضافات')) {
    const itemId = asText(row.menu_item_id, 'معرّف الصنف')
    const list = addonsByItem.get(itemId) ?? []
    list.push({ id: asText(row.id, 'الإضافة'), label: asText(row.label, 'اسم الإضافة'), priceYer: asNumber(row.price_yer, 'سعر الإضافة') })
    addonsByItem.set(itemId, list)
  }
  const menuItems: RestaurantMenuItem[] = asRows(itemsResult.data, 'قائمة المطعم').map((row) => ({
    id: asText(row.id, 'الصنف'),
    name: asText(row.name, 'اسم الصنف'),
    category: asText(row.category_name, 'قسم الصنف'),
    portions: portionsByItem.get(asText(row.id, 'الصنف')) ?? [],
    addons: addonsByItem.get(asText(row.id, 'الصنف')) ?? [],
    active: asBoolean(row.active),
    createdAt: asText(row.created_at, 'تاريخ إنشاء الصنف'),
    updatedAt: asText(row.updated_at, 'تاريخ تحديث الصنف'),
  }))
  const addonsByLine = new Map<string, RestaurantOrderAddon[]>()
  for (const row of asRows(lineAddonsResult.data, 'إضافات الطلبات')) {
    const lineId = asText(row.order_line_id, 'سطر الطلب')
    const list = addonsByLine.get(lineId) ?? []
    list.push({
      addonId: typeof row.addon_id === 'string' ? row.addon_id : asText(row.id, 'الإضافة'),
      labelSnapshot: asText(row.addon_label_snapshot, 'اسم الإضافة'),
      unitPriceYer: asNumber(row.unit_price_yer, 'سعر الإضافة'),
    })
    addonsByLine.set(lineId, list)
  }
  const linesByOrder = new Map<string, RestaurantOrderLine[]>()
  for (const row of asRows(linesResult.data, 'أسطر الطلبات')) {
    const orderId = asText(row.order_id, 'الطلب')
    const lineId = asText(row.id, 'سطر الطلب')
    const list = linesByOrder.get(orderId) ?? []
    list.push({
      id: lineId,
      menuItemId: typeof row.menu_item_id === 'string' ? row.menu_item_id : '',
      itemNameSnapshot: asText(row.item_name_snapshot, 'اسم الصنف بالفاتورة'),
      portionId: typeof row.portion_id === 'string' ? row.portion_id : '',
      portionLabelSnapshot: asText(row.portion_label_snapshot, 'الحصة بالفاتورة'),
      quantity: asNumber(row.quantity, 'عدد الحصص'),
      unitPriceYer: asNumber(row.unit_price_yer, 'سعر الحصة'),
      addons: addonsByLine.get(lineId) ?? [],
      lineTotalYer: asNumber(row.line_total_yer, 'إجمالي السطر'),
    })
    linesByOrder.set(orderId, list)
  }
  const orders: RestaurantOrder[] = asRows(ordersResult.data, 'الطلبات').map((row) => ({
    id: asText(row.id, 'الطلب'),
    orderNumber: asNumber(row.order_number, 'رقم الطلب'),
    createdAt: asText(row.created_at, 'تاريخ الطلب'),
    updatedAt: asText(row.updated_at, 'تحديث الطلب'),
    customerLabel: typeof row.customer_label === 'string' ? row.customer_label : undefined,
    tableLabel: typeof row.table_label === 'string' ? row.table_label : undefined,
    note: typeof row.note === 'string' ? row.note : undefined,
    status: asText(row.status, 'حالة الطلب') as RestaurantOrderStatus,
    lines: linesByOrder.get(asText(row.id, 'الطلب')) ?? [],
    totalYer: asNumber(row.total_yer, 'إجمالي الطلب'),
  }))
  return {
    ...emptyRestaurantWorkspace(),
    nextOrderNumber: Math.max(0, ...orders.map((order) => order.orderNumber)) + 1,
    menuItems,
    orders,
  }
}

export async function saveRestaurantMenuItemCloud(storeId: string, item: RestaurantMenuItem): Promise<void> {
  const { error } = await getSupabaseClient().rpc('save_restaurant_menu_item', {
    p_store_id: storeId,
    p_item_id: item.id,
    p_name: item.name,
    p_category_name: item.category,
    p_portions: item.portions.map((portion, sortOrder) => ({ id: portion.id, label: portion.label, priceYer: portion.priceYer, active: true, sortOrder })),
    p_addons: item.addons.map((addon, sortOrder) => ({ id: addon.id, label: addon.label, priceYer: addon.priceYer, active: true, sortOrder })),
    p_active: item.active,
  })
  if (error) throw error
}

export async function createRestaurantOrderCloud(
  storeId: string,
  input: Pick<RestaurantOrder, 'customerLabel' | 'tableLabel' | 'note' | 'lines'>,
  idempotencyKey: string,
): Promise<void> {
  const { error } = await getSupabaseClient().rpc('create_restaurant_order', {
    p_store_id: storeId,
    p_idempotency_key: idempotencyKey,
    p_customer_label: input.customerLabel ?? null,
    p_table_label: input.tableLabel ?? null,
    p_note: input.note ?? null,
    p_lines: input.lines.map((line) => ({
      id: line.id,
      menuItemId: line.menuItemId,
      portionId: line.portionId,
      quantity: line.quantity,
      addons: line.addons.map((addon) => ({ addonId: addon.addonId })),
    })),
  })
  if (error) throw error
}

export async function setRestaurantOrderStatusCloud(
  storeId: string,
  orderId: string,
  status: 'preparing' | 'ready' | 'delivered' | 'cancelled',
): Promise<void> {
  const { error } = await getSupabaseClient().rpc('set_restaurant_order_status', {
    p_store_id: storeId,
    p_order_id: orderId,
    p_status: status,
  })
  if (error) throw error
}
