import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { liveQuery } from 'dexie'
import { RefreshCw } from 'lucide-react'
import type { Store } from '../../domain/types'
import { adenDateKey } from '../../domain/ledger'
import {
  refreshPharmacy,
  submitPharmacy,
  type Command,
  type Receipt,
  type Snapshot,
} from '../../data/pharmacyCloud'
import { localData, type Workspace } from './workspace'
import { Catalog } from './PharmacyCatalog'
import { Invoice } from './Invoice'
import { Lots, Returns } from './Lots'
import { Dashboard, PharmacyReports } from './Dashboard'
import { History } from './Receipt'
import './pharmacy.css'

const headings: Record<string, string> = {
  '/': 'نظرة على الصيدلية',
  '/pos': 'البيع السريع',
  '/products': 'الأدوية والمنتجات',
  '/purchases': 'المشتريات والموردون',
  '/inventory': 'التشغيلات والجرد',
  '/returns': 'المرتجعات',
  '/reports': 'تقارير الصيدلية',
}
const message = (err: unknown) => (err instanceof Error ? err.message : 'تعذّر التحقق من نتيجة العملية')
export default function PharmacyScreen({ store, offline = false }: { store: Store; offline?: boolean }) {
  const { pathname } = useLocation()
  const [data, setData] = useState<Awaited<ReturnType<typeof localData>>>()
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const [busy, setBusy] = useState(false)
  const [notice, warn] = useState('')
  const [connection, setConnection] = useState('')
  const [last, setLast] = useState<{ receipt: Receipt; credit: boolean; day: string }>()
  const [revision, bump] = useState(0)
  const lock = useRef(false)
  const generation = useRef(0)
  const today = snapshot?.today || adenDateKey()
  const connected = !offline && store.syncStatus === 'linked'
  const refresh = useCallback(
    async (synced = false) => {
      const current = ++generation.current
      if (!connected || !navigator.onLine) {
        setSnapshot(undefined)
        return
      }
      try {
        const remote = await refreshPharmacy(store, synced)
        if (current === generation.current && navigator.onLine) {
          setSnapshot(remote)
          setConnection('')
        }
      } catch (e) {
        if (current === generation.current) {
          setSnapshot(undefined)
          setConnection(message(e))
        }
      }
    },
    [connected, store],
  )
  useEffect(() => {
    const subscription = liveQuery(() => localData(store, today)).subscribe({
      next: setData,
      error: (e) => warn(message(e)),
    })
    return () => subscription.unsubscribe()
  }, [store, today])
  useEffect(() => {
    const invalidate = () => { generation.current += 1 }
    const disconnect = () => {
      invalidate()
      setSnapshot(undefined)
      setConnection('انقطع الاتصال. الصرف متوقف')
    }
    const reload = () => {
      if (!lock.current) void refresh()
    }
    const afterSync = (event: Event) => {
      if (!lock.current && (event as CustomEvent).detail === store.id) void refresh(true)
    }
    window.addEventListener('daftar:pharmacy-sync', afterSync)
    window.addEventListener('offline', disconnect)
    window.addEventListener('online', reload)
    const timer = window.setTimeout(reload, 0)
    return () => {
      invalidate()
      window.removeEventListener('daftar:pharmacy-sync', afterSync)
      clearTimeout(timer)
      window.removeEventListener('offline', disconnect)
      window.removeEventListener('online', reload)
    }
  }, [refresh, store.id])
  async function run<T>(job: () => Promise<T>) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    warn('')
    try {
      return await job()
    } catch (e) {
      warn(message(e))
    } finally {
      await refresh()
      lock.current = false
      setBusy(false)
    }
  }
  const submit = async (command: Command) =>
    run(async () => {
      if (offline) throw new Error('الصرف متوقف دون اتصال')
      const receipt = await submitPharmacy(store, command)
      setLast({ receipt, credit: command.payment === 'credit', day: command.today })
      warn('أكّد الخادم العملية · ' + (receipt.document || receipt.request).slice(0, 8))
      bump((v) => v + 1)
      return receipt
    })
  if (!data) return <div role="status">{notice || 'تحميل بيانات الصيدلية…'}</div>
  const w: Workspace = {
    ...data,
    store,
    today,
    snapshot,
    busy,
    warn,
    submit,
    ready: !!snapshot && !busy && !data.pending && !data.closed && connected,
    update: async (job, text) => {
      await run(async () => {
        await job()
        warn(text)
      })
    },
  }
  const pending = data.pending?.payload as Command | undefined
  const kinds = {
    sale: 'بيع',
    purchase: 'توريد',
    damage: 'إتلاف',
    count: 'جرد',
    hold: 'حجز',
    recall: 'سحب',
    supplierReturn: 'إرجاع للمورد',
    return: 'مرتجع بيع',
  }
  return (
    <div className="ph" dir="rtl">
      <div className="ph-stack">
        <header className={`ph-row ${pathname === '/' ? 'ph-home-header' : 'ph-screen-header'}`}>
          <div>
            <h1>{headings[pathname]}</h1>
            <small>
              {snapshot ? 'تاريخ الخادم · ' + today : 'عرض محلي · الصرف متوقف حتى التحقق من الخادم'}
            </small>
          </div>
          {connected && (
            <button className="ph-btn" disabled={busy} onClick={() => run(async () => {})}>
              <RefreshCw size={16} />
              {busy ? 'جارٍ التحقق' : 'تحديث'}
            </button>
          )}
        </header>
        {connection && (
          <p className="ph-note" role="alert">
            {connection}
          </p>
        )}
        {notice && (
          <div className="ph-note ph-row" role="status">
            {notice}
            <button type="button" className="ph-link" onClick={() => warn('')}>
              إخفاء
            </button>
          </div>
        )}
        {pathname === '/pos' && last?.receipt.kind === 'sale' && <History w={w} last={last} />}
        {pending && !busy && (
          <div className="ph-note">
            عملية {kinds[pending.kind]} غير مؤكدة من {pending.today} ·{' '}
            {data.pending?.idempotencyKey.slice(0, 8)}. ستعيد المحاولة إرسال الطلب نفسه إذا لم يُسجّل.
            {'lines' in pending ? (
              pending.lines.map((l, i) => (
                <p key={i}>
                  {data.products.find((p) => p.id === l.productId)?.name} · {l.quantity} × {l.factor} ·{' '}
                  {l.price} ر.ي للوحدة
                </p>
              ))
            ) : (
              <p>
                {snapshot?.lots.find((l) => l.id === pending.lot)?.number} · {pending.quantity} ·{' '}
                {pending.note}
              </p>
            )}
            <button className="ph-btn" disabled={!connected} onClick={() => submit(pending)}>
              التحقق وإعادة المحاولة بالمفتاح الأصلي
            </button>
          </div>
        )}
        {pathname === '/' && <Dashboard w={w} />}
        {pathname === '/products' && <Catalog w={w} />}
        {(pathname === '/pos' || pathname === '/purchases') && (
          <Invoice key={pathname + revision} w={w} buy={pathname === '/purchases'} />
        )}
        {pathname === '/pos' && <History w={w} />}
        {pathname === '/inventory' && <Lots w={w} />}
        {pathname === '/returns' && <Returns w={w} />}
        {pathname === '/reports' && <PharmacyReports w={w} />}
      </div>
    </div>
  )
}
