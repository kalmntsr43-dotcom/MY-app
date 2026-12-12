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
    expect(screen.match(/disabled=\{savingAction !== null \|\| hasRecoveredPayment\}/g)).toHaveLength(3)
    expect(screen).toContain("if (!hasRecoveredPayment) selectPaymentParty('supplier', supplier.id)")
    expect(screen).toContain('disabled={savingAction !== null || selectedParty.balance <= 0 || hasRecoveredPayment}')
    expect(screen).toContain('createPayment({ ...paymentCommand, idempotencyKey })')
  })
})

describe('direct debt transfer form', () => {
  it('exposes the existing account action and renders the form only for authorized roles', () => {
    expect(screen).toContain("onClick={() => openDebtFor('customer', customer.id)}")
    expect(screen).toContain('{supplierAccess && <OpeningDebtForm')
    expect(screen).toContain("debt.referenceId === store.id ? 'دين سابق / رصيد افتتاحي' : 'دين فاتورة'")
  })
})
