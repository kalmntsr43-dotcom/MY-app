import { describe, expect, it } from 'vitest'
const files = import.meta.glob(['./CashScreen.tsx'], { eager: true, query: '?raw', import: 'default' })
const source = files['./CashScreen.tsx'] as string

describe('cash screen data readiness and operation wiring', () => {
  it('reads the cash snapshot together and ignores superseded loads', () => {
    expect(source).toContain("'r', [db.cashAccounts, db.cashMovements, db.expenses, db.dayCloses]")
    expect(source).toContain('if (revision !== loadRevision.current) return')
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
    expect(source).toContain('closeDay(store.id, parseIntegerAmount(actual), closeNote)')
    expect(source).toContain('if (cashActionLock.current || !dataReady || close || pendingCashAction) return')
    expect(source).toContain('(Boolean(close) && !pendingCashAction)')
  })
  it('separates load errors from saved operation receipts', () => {
    expect(source).toContain('setLoadError(caught instanceof Error')
    expect(source).toContain('لم يؤكد هذا الخطأ فشل أي عملية حفظ سابقة')
    expect(source.indexOf("setSuccess(withdrawal ? 'تم تسجيل السحب الشخصي'")).toBeLessThan(source.indexOf('const remainingIntents'))
  })
})
