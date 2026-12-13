import { describe, expect, it } from 'vitest'

const files = import.meta.glob(['./DebtScreen.tsx'], { eager: true, query: '?raw', import: 'default' })
const screen = files['./DebtScreen.tsx'] as string

describe('debt payment account selection wiring', () => {
  it('clears account-specific payment fields only when the selected account changes', () => {
    const handler = screen.slice(screen.indexOf('function selectPaymentParty('), screen.indexOf('const paymentPreview'))
    expect(handler).toContain('if (nextType === partyType && nextId === partyId) return')
    for (const update of ["setPartyType(nextType)", "setPartyId(nextId)", "setAmount('')", "setPaymentChannel('نقد كاش')", "setPaymentNote('')"]) {
      expect(handler).toContain(update)
    }
  })

  it('uses the same selection handler for the type, account and supplier card', () => {
    expect(screen).toContain("selectPaymentParty(event.target.value === 'supplier' && supplierAccess ? 'supplier' : 'customer', '')")
    expect(screen).toContain('selectPaymentParty(partyType, event.target.value)')
    expect(screen).toContain("selectPaymentParty('supplier', supplier.id)")
    expect(screen).not.toContain('onClick={() => setPartyId(supplier.id)}')
  })

  it('guards account changes during saving and recovered operations across activities', () => {
    expect(screen).toContain("const hasRecoveredPayment = pendingIntents.some(intent => intent.executionState !== 'completed')")
    expect(screen.match(/disabled=\{savingAction !== null \|\| hasRecoveredPayment \|\| !dataReady \|\| !recoveryReady\}/g)).toHaveLength(4)
    const direct = screen.split('\n').find(line => line.includes('تحصيل من ${customer.name}')) ?? ''
    expect(direct).toContain('disabled={savingAction !== null || hasRecoveredPayment || !dataReady || !recoveryReady}')
    expect(direct).toContain('if (actionLock.current || savingAction !== null || hasRecoveredPayment || !dataReady || !recoveryReady) return')
    expect(direct).toContain("selectPaymentParty('customer', customer.id)")
    expect(screen).toContain("if (!hasRecoveredPayment) selectPaymentParty('supplier', supplier.id)")
    expect(screen).toContain('disabled={savingAction !== null || selectedParty.balance <= 0 || hasRecoveredPayment || !dataReady || !recoveryReady}')
    expect(screen).toContain('createPayment({ ...paymentCommand, idempotencyKey })')
  })
})

describe('direct debt transfer form', () => {
  it('exposes the existing account action and renders the form only for authorized roles', () => {
    expect(screen).toContain("onClick={() => openDebtFor('customer', customer.id)}")
    expect(screen).toContain('{supplierAccess && <OpeningDebtForm')
    expect(screen).toContain("debtSourceLabel(debt, store.id)")
  })
})

it('blocks payment before loading and recovery and uses the durable retry guard', () => {
  expect(screen).toContain('if (actionLock.current || !dataReady || !recoveryReady || !selectedParty) return')
  expect(screen).toContain('requireOriginalPending: true')
  expect(screen).toContain('إعادة تحميل الحسابات')
})

it('gives account selection and payment amount explicit accessible names', () => {
  expect(screen).toContain('aria-label="نوع الحساب"')
  expect(screen).toContain("aria-label={partyType === 'customer' ? 'العميل' : 'المورد'}")
  expect(screen).toContain('aria-label="مبلغ التسديد · ر.ي"')
})
