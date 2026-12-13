// Test-only browser entry; not imported by the production application.
import { db } from '../../src/data/db'
import { getSupabaseClient } from '../../src/supabaseClient'
import { createStoreRestoreRequestKey, downloadStoreSnapshot } from '../../src/data/storeSnapshot'
import { hydrateEmptyStoreFromSnapshot } from '../../src/data/storeHydration'
import { processStoreSync, resolveProductSyncConflict } from '../../src/data/syncWorker'
import { saveProduct } from '../../src/domain/products'
import { createExpense, createPurchase, createSale, openCash } from '../../src/domain/operations'
import { createCustomer } from '../../src/domain/contacts'
import { createOpeningDebt } from '../../src/domain/openingDebt'
import { adenDateKey } from '../../src/domain/ledger'
import { createSameDeviceRecoveryBackup, validateSameDeviceRecoveryBackup } from '../../src/data/sameDeviceRecoveryBackup'
import { getStableDeviceId } from '../../src/data/deviceIdentity'
import { createPortableOfflineBackup, restorePortableOfflineBackup } from '../../src/data/portableOfflineBackup'
import { discardAuthorizedImportedCopy } from '../../src/data/legacyReconciliationRuntime'

if (import.meta.env.VITE_SUPABASE_URL !== 'http://127.0.0.1:54321') {
  throw new Error('Stage 5 browser fixture requires disposable local Supabase')
}

const api = {
  async signInTrial() {
    const {data,error}=await getSupabaseClient().auth.signInAnonymously()
    if(error||!data.user||data.user.is_anonymous!==true)throw new Error('isolated guest signup failed')
    return data.user.id
  },
  async currentIdentity(){
    const {data,error}=await getSupabaseClient().auth.getUser()
    if(error||!data.user)throw new Error('isolated user lookup failed')
    return {id:data.user.id,anonymous:data.user.is_anonymous===true,confirmed:Boolean(data.user.email_confirmed_at)}
  },
  async signIn(email: string, password: string) {
    const { error } = await getSupabaseClient().auth.signInWithPassword({ email, password })
    if (error) throw error
  },
  async link(storeId: string, key: string) {
    const { error } = await getSupabaseClient().rpc('link_pending_store_for_current_user', {
      p_store_id: storeId, p_idempotency_key: key, p_name: 'Stage 5 isolated browser',
      p_activity: 'mixed', p_prevent_negative_stock: true, p_protocol_version: 1,
    })
    if (error) throw error
  },
  async hydrate(storeId: string) {
    const snapshot = await downloadStoreSnapshot(getSupabaseClient(), storeId, createStoreRestoreRequestKey())
    return hydrateEmptyStoreFromSnapshot(snapshot)
  },
  sync: processStoreSync,
  portable: createPortableOfflineBackup,
  importPortable: restorePortableOfflineBackup,
  discardImported: discardAuthorizedImportedCopy,
  open(storeId: string, key: string) {
    return openCash({ storeId, openingBalance: 1000, idempotencyKey: key })
  },
  expense(storeId: string, key: string, amount: number) {
    return createExpense({ storeId, amount, category: 'Stage 5 test', idempotencyKey: key })
  },
  openingDebt(storeId: string, partyId: string, key: string, note: string) {
    return createOpeningDebt({storeId,partyType:'customer',partyId,amount:37,dateKey:adenDateKey(),note,idempotencyKey:key})
  },
  customer(storeId: string, name: string) {
    return createCustomer({ storeId, name })
  },
  product(storeId: string) {
    return saveProduct(storeId, {
      name: 'Stage 5 catalog', quantity: 0, unit: 'piece', unitsPerCarton: 1, stockValue: 0,
      lastKnownCost: 100, retailPrice: 150, wholesalePrice: 130, reorderLevel: 0, archived: false,
    })
  },
  async editProduct(storeId: string, productId: string, price: number) {
    const product = await db.products.get(productId)
    if (!product || product.storeId !== storeId) throw new Error('isolated fixture product missing')
    return saveProduct(storeId, { ...product, retailPrice: price }, productId)
  },
  async keepRemote(storeId: string, eventId: string) {
    return resolveProductSyncConflict(storeId, eventId, 'keep_remote')
  },
  purchase(storeId: string, productId: string, key: string) {
    return createPurchase({ storeId, lines: [{ productId, quantity: 4, unitCost: 100 }],
      cashPaid: 400, creditPaid: 0, idempotencyKey: key })
  },
  sale(storeId: string, productId: string, key: string) {
    return createSale({ storeId, lines: [{ productId, quantity: 2, unitPrice: 200 }],
      cashPaid: 400, creditPaid: 0, idempotencyKey: key })
  },
  async state(storeId: string) {
    return {
      store: await db.stores.get(storeId),
      cash: await db.cashAccounts.where('storeId').equals(storeId).first(),
      expenses: await db.expenses.where('storeId').equals(storeId).toArray(),
      movements: await db.cashMovements.where('storeId').equals(storeId).toArray(),
      customers: await db.customers.where('storeId').equals(storeId).toArray(),
      products: await db.products.where('storeId').equals(storeId).toArray(),
      sales: await db.sales.where('storeId').equals(storeId).toArray(),
      purchases: await db.purchases.where('storeId').equals(storeId).toArray(),
      stockMovements: await db.stockMovements.where('storeId').equals(storeId).toArray(),
      outbox: await db.syncOutbox.where('storeId').equals(storeId).toArray(),
      cursor: await db.syncCursors.get(storeId),
      deviceId: await getStableDeviceId(),
    }
  },
  async backup() {
    return createSameDeviceRecoveryBackup(await getStableDeviceId())
  },
  async validateBackup(value: unknown) {
    return (await validateSameDeviceRecoveryBackup(value, await getStableDeviceId())).valid
  },
}

Object.assign(window, { stage5: api })
