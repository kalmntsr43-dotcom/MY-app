import { describe, expect, it } from 'vitest'
import loader from './loadCashSnapshot?raw'
import gate from '../../components/latestRead?raw'
const files = import.meta.glob(['./CashScreen.tsx'], { eager: true, query: '?raw', import: 'default' })
const source = files['./CashScreen.tsx'] as string

describe('cash screen data readiness and operation wiring', () => {
  it('reads the cash snapshot together and ignores superseded loads', () => {
    expect(loader).toContain("'r', [db.cashAccounts, db.cashMovements, db.expenses, db.dayCloses]")
    expect(gate).toContain('if (revision === this.revision) publish(result)')
    expect(source).toContain('return () => readGate.invalidate()')
    expect(source).toContain('setClose(result.data.close)')
    expect(source).toContain('setClose(result)')
    expect(source).toContain('const dataReady = !loading && !loadError')
  })
  it('does not present unread cash or closing status as confirmed', () => {
    expect(source).toContain("dataReady && cash ? formatMoney(cash.balance) : '—'")
    expect(source).toContain("dataReady && cash ? formatMoney(cash.openingBalance) : '—'")
    expect(source).toContain("!dataReady ? (loading ? 'جارٍ التحقق' : 'غير متاح')")
    expect(source).not.toContain('formatMoney(cash?.balance ?? 0)')
  })
  it('keeps domain operations and their retry paths while disabling unsafe submissions', () => {
    expect(source).toContain('createExpense({ ...command, idempotencyKey })')
    expect(source).toContain('createWithdrawal({ ...command, idempotencyKey })')
    expect(source).toContain('closeDay(store.id, parseIntegerAmount(actual), closeNote, dayKey)')
    expect(source).toContain('if (cashActionLock.current || !dataReady || close || pendingCashAction) return')
    expect(source).toContain('(Boolean(close) && !pendingCashAction)')
  })
  it('separates load errors from saved operation receipts', () => {
    expect(gate).toContain('caught instanceof Error ? caught.message : fallback')
    expect(source).toContain('else setLoadError(result.error)')
    expect(source).toContain("'تعذر تحميل بيانات الصندوق'")
    expect(source).toContain('لم يؤكد هذا الخطأ فشل أي عملية حفظ سابقة')
    expect(source.indexOf("setSuccess(withdrawal ? 'تم تسجيل السحب الشخصي'")).toBeLessThan(source.indexOf('const remainingIntents'))
  })
})

it('does not use a previous day count or cash snapshot after midnight', () => {
  expect(source).toContain('snapshotDay === dayKey')
  expect(source).toContain("closeDraft.dayKey === dayKey ? closeDraft.actual : ''")
  expect(source).toContain('adenDateKey() !== dayKey')
  expect(source).toContain('loadCashSnapshot(store.id, dayKey)')
})
