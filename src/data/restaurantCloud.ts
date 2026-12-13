import { openVerifiedWorkspaceCloud } from './verifiedWorkspaceCloud'
import type { Role } from '../domain/types'
const MEMBER_ROLES:readonly Role[]=['owner','manager','cashier']
const MANAGER_ROLES:readonly Role[]=['owner','manager']
async function restaurantRpc(name:string,args:Row,roles:readonly Role[]=MEMBER_ROLES){
  if(typeof args.p_store_id!=='string')throw new Error('معرّف المحل غير صالح.')
  const {client,verify}=await openVerifiedWorkspaceCloud(args.p_store_id,roles)
  const result=await client.rpc(name,args)
  if(!result.error)await verify()
  return result
}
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

export interface RestaurantCustomer { id: string; name: string; phone?: string; balance: number }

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
  const {client,verify}=await openVerifiedWorkspaceCloud(storeId,MEMBER_ROLES)
  const [itemsResult, portionsResult, addonsResult, ordersResult, linesResult, lineAddonsResult, salesResult, refundsResult] = await Promise.all([
    client.from('restaurant_menu_items').select('*').eq('store_id', storeId).order('created_at', { ascending: false }),
    client.from('restaurant_portions').select('*').eq('store_id', storeId).eq('active', true).order('sort_order'),
    client.from('restaurant_addons').select('*').eq('store_id', storeId).eq('active', true).order('sort_order'),
    client.from('restaurant_orders').select('*').eq('store_id', storeId).order('created_at', { ascending: false }).limit(500),
    client.from('restaurant_order_lines').select('*').eq('store_id', storeId),
    client.from('restaurant_order_line_addons').select('*').eq('store_id', storeId),
    client.from('sales').select('id,restaurant_order_id,status,cash_paid,credit_paid,customer_id').eq('store_id', storeId).eq('source_type', 'restaurant').not('restaurant_order_id', 'is', null),
    client.from('restaurant_order_refunds').select('order_id,refund_amount').eq('store_id', storeId),
  ])
  for (const result of [itemsResult, portionsResult, addonsResult, ordersResult, linesResult, lineAddonsResult, salesResult, refundsResult]) {
    if (result.error) throw result.error
  }
  await verify()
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
  const salesByOrder = new Map<string, Row>()
  for (const row of asRows(salesResult.data, 'تسويات الطلبات')) {
    if (typeof row.restaurant_order_id !== 'string') continue
    salesByOrder.set(row.restaurant_order_id, row)
  }
  const refundsByOrder = new Map<string, number>()
  for (const row of asRows(refundsResult.data, 'استردادات الطلبات')) {
    if (typeof row.order_id === 'string') refundsByOrder.set(row.order_id, asNumber(row.refund_amount, 'مبلغ الاسترداد'))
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
    ...(refundsByOrder.has(asText(row.id, 'الطلب')) ? { refundAmount: refundsByOrder.get(asText(row.id, 'الطلب')) } : {}),
    ...(salesByOrder.has(asText(row.id, 'الطلب')) ? {
      saleId: asText(salesByOrder.get(asText(row.id, 'الطلب'))?.id, 'فاتورة المطعم'),
      saleStatus: asText(salesByOrder.get(asText(row.id, 'الطلب'))?.status, 'حالة الفاتورة') as 'confirmed' | 'cancelled',
      cashPaid: asNumber(salesByOrder.get(asText(row.id, 'الطلب'))?.cash_paid, 'المدفوع نقداً'),
      creditPaid: asNumber(salesByOrder.get(asText(row.id, 'الطلب'))?.credit_paid, 'المدفوع آجلاً'),
      ...(typeof salesByOrder.get(asText(row.id, 'الطلب'))?.customer_id === 'string' ? { customerId: salesByOrder.get(asText(row.id, 'الطلب'))?.customer_id as string } : {}),
    } : {}),
  }))
  return {
    ...emptyRestaurantWorkspace(),
    nextOrderNumber: Math.max(0, ...orders.map((order) => order.orderNumber)) + 1,
    menuItems,
    orders,
  }
}

export async function saveRestaurantMenuItemCloud(storeId: string, item: RestaurantMenuItem): Promise<void> {
  const { error } = await restaurantRpc('save_restaurant_menu_item', {
    p_store_id: storeId,
    p_item_id: item.id,
    p_name: item.name,
    p_category_name: item.category,
    p_portions: item.portions.map((portion, sortOrder) => ({ id: portion.id, label: portion.label, priceYer: portion.priceYer, active: true, sortOrder })),
    p_addons: item.addons.map((addon, sortOrder) => ({ id: addon.id, label: addon.label, priceYer: addon.priceYer, active: true, sortOrder })),
    p_active: item.active,
  },MANAGER_ROLES)
  if (error) throw error
}

export class RestaurantPriceConflictError extends Error {
  constructor() { super('تغيرت أسعار القائمة. لم يُنشأ الطلب؛ راجع الأسعار قبل الإرسال.'); this.name='RestaurantPriceConflictError' }
}

export async function createRestaurantOrderCloud(
  storeId: string,
  input: Pick<RestaurantOrder, 'customerLabel' | 'tableLabel' | 'note' | 'lines'>,
  idempotencyKey: string,
): Promise<{totalYer:number;priceConflict:boolean}> {
  const { data,error } = await restaurantRpc('create_restaurant_order_checked', {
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
    p_expected_lines: input.lines.map(line=>({menuItemId:line.menuItemId,portionId:line.portionId,quantity:line.quantity,unitPriceYer:line.unitPriceYer,addons:line.addons.map(addon=>({addonId:addon.addonId,unitPriceYer:addon.unitPriceYer})).sort((a,b)=>a.addonId.localeCompare(b.addonId))})),
  })
  if (error) {
    if (error.message === 'restaurant_order_price_conflict_uncommitted') throw new RestaurantPriceConflictError()
    throw error
  }
  const receipt = data as Row | null
  if (!receipt || receipt.ok !== true || typeof receipt.orderId !== 'string' || typeof receipt.priceConflict !== 'boolean') throw new Error('لم يصل تأكيد صالح للطلب.')
  return {totalYer:asNumber(receipt.totalYer,'إجمالي الطلب'),priceConflict:receipt.priceConflict}
}

export async function setRestaurantOrderStatusCloud(
  storeId: string,
  orderId: string,
  status: 'preparing' | 'ready' | 'delivered' | 'cancelled',
): Promise<void> {
  const { error } = await restaurantRpc('set_restaurant_order_status', {
    p_store_id: storeId,
    p_order_id: orderId,
    p_status: status,
  })
  if (error) throw error
}


export async function loadRestaurantCustomers(storeId: string): Promise<RestaurantCustomer[]> {
  const {client,verify}=await openVerifiedWorkspaceCloud(storeId,MEMBER_ROLES)
  const { data, error } = await client
    .from('customers')
    .select('id,name,phone,balance')
    .eq('store_id', storeId)
    .order('name')
  if (error) throw error
  await verify()
  return asRows(data, 'العملاء').map((row) => ({
    id: asText(row.id, 'العميل'),
    name: asText(row.name, 'اسم العميل'),
    ...(typeof row.phone === 'string' ? { phone: row.phone } : {}),
    balance: asNumber(row.balance, 'رصيد العميل'),
  }))
}

export async function settleRestaurantOrderCloud(
  storeId: string,
  orderId: string,
  dateKey: string,
  cashPaid: number,
  customerId?: string,
): Promise<void> {
  const { error } = await restaurantRpc('settle_restaurant_order', {
    p_store_id: storeId,
    p_order_id: orderId,
    p_date_key: dateKey,
    p_cash_paid: cashPaid,
    p_customer_id: customerId ?? null,
  })
  if (error) throw error
}

export async function cancelRestaurantOrderCloud(
  storeId: string,
  orderId: string,
  reason: string,
  idempotencyKey: string,
): Promise<{ refundAmount: number; replayed: boolean }> {
  const { data, error } = await restaurantRpc('cancel_restaurant_order', {
    p_store_id: storeId,
    p_order_id: orderId,
    p_reason: reason,
    p_idempotency_key: idempotencyKey,
  })
  if (error) throw error
  if (!data || typeof data !== 'object') throw new Error('استجابة إلغاء الطلب من الخادم غير صالحة.')
  const result = data as Record<string, unknown>
  return {
    refundAmount: asNumber(result.refundAmount, 'مبلغ الاسترداد'),
    replayed: result.replayed === true,
  }
}
