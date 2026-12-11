// Test-only browser entry; not imported by the production application.
import { db } from '../../src/data/db'
import { getSupabaseClient } from '../../src/supabaseClient'
import { createStoreRestoreRequestKey, downloadStoreSnapshot } from '../../src/data/storeSnapshot'
import { hydrateEmptyStoreFromSnapshot } from '../../src/data/storeHydration'
import { processStoreSync } from '../../src/data/syncWorker'
import { createExpense, openCash } from '../../src/domain/operations'
import { createCustomer } from '../../src/domain/contacts'
import { createSameDeviceRecoveryBackup, validateSameDeviceRecoveryBackup } from '../../src/data/sameDeviceRecoveryBackup'
import { getStableDeviceId } from '../../src/data/deviceIdentity'

if (import.meta.env.VITE_SUPABASE_URL !== 'http://127.0.0.1:54321') {
  throw new Error('Stage 5 browser fixture requires disposable local Supabase')
}

const api = {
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
  open(storeId: string, key: string) {
    return openCash({ storeId, openingBalance: 1000, idempotencyKey: key })
  },
  expense(storeId: string, key: string, amount: number) {
    return createExpense({ storeId, amount, category: 'Stage 5 test', idempotencyKey: key })
  },
  customer(storeId: string, name: string) {
    return createCustomer({ storeId, name })
  },
  async state(storeId: string) {
    return {
      cash: await db.cashAccounts.where('storeId').equals(storeId).first(),
      expenses: await db.expenses.where('storeId').equals(storeId).toArray(),
      movements: await db.cashMovements.where('storeId').equals(storeId).toArray(),
      customers: await db.customers.where('storeId').equals(storeId).toArray(),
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
