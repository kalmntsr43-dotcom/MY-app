import { createRoot } from 'react-dom/client'
import { MemoryRouter, Link } from 'react-router-dom'
import { db } from '../../src/data/db'
import type { Store } from '../../src/domain/types'
import PharmacyScreen from '../../src/features/pharmacy/PharmacyScreen'
import '../../src/index.css'

// Disposable IndexedDB in a clean test context only. The integrated browser
// runner supplies synthetic IDs and intercepts RPCs against loopback Postgres.
const params = new URLSearchParams(location.search)
const now = new Date().toISOString()
const id = params.get('store') || 'pharmacy-fixture'
const linked = params.has('store') && import.meta.env.VITE_SUPABASE_URL === 'http://127.0.0.1:55439'
const store: Store = {
  id,
  storeId: id,
  name: 'صيدلية الاختبار',
  activity: 'pharmacy',
  role: 'owner',
  ownerUserId: params.get('owner') || 'pharmacy-fixture-owner',
  syncStatus: linked ? 'linked' : 'pending_link',
  createdAt: now,
  updatedAt: now,
  preventNegativeStock: true,
}
if (!(await db.stores.get(id))) {
  await db.stores.add(store)
  if (linked) await db.syncCursors.add({ storeId: id, revision: 0, updatedAt: now })
}
createRoot(document.getElementById('root')!).render(
  <MemoryRouter>
    <nav className="flex flex-wrap gap-4 p-2">
      {['/', '/products', '/purchases', '/pos', '/inventory', '/returns', '/reports'].map((to) => (
        <Link key={to} to={to}>
          {to}
        </Link>
      ))}
    </nav>
    <div className="workspace-shell p-3" data-layout-mode={params.get('layout') || 'desktop'}>
      <main id="workspace-content">
        <PharmacyScreen store={store} />
      </main>
    </div>
  </MemoryRouter>,
)
