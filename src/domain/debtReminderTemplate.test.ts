import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  DEBT_REMINDER_DEFAULT_TEMPLATE,
  buildDebtReminderMessage,
  getDebtReminderTemplate,
  saveDebtReminderTemplate,
  validateDebtReminderTemplate,
} from './debtReminderTemplate'

const originalStorage = globalThis.localStorage
const values = new Map<string, string>()

beforeEach(() => {
  values.clear()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    },
  })
})

afterEach(() => {
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: originalStorage })
})

describe('debt reminder templates', () => {
  it('uses the default template when no custom text is saved', () => {
    expect(getDebtReminderTemplate('store-1')).toBe(DEBT_REMINDER_DEFAULT_TEMPLATE)
  })

  it('provides a polite, clear default reminder with every required data token', () => {
    expect(DEBT_REMINDER_DEFAULT_TEMPLATE).toContain('السلام عليكم')
    expect(DEBT_REMINDER_DEFAULT_TEMPLATE).toContain('{customerName}')
    expect(DEBT_REMINDER_DEFAULT_TEMPLATE).toContain('{storeName}')
    expect(DEBT_REMINDER_DEFAULT_TEMPLATE).toContain('{balance}')
    expect(validateDebtReminderTemplate(DEBT_REMINDER_DEFAULT_TEMPLATE)).toBeNull()
  })

  it('saves a customized template per store', () => {
    saveDebtReminderTemplate('store-1', 'مرحباً {customerName} من {storeName}، المتبقي {balance}')
    expect(getDebtReminderTemplate('store-1')).toBe('مرحباً {customerName} من {storeName}، المتبقي {balance}')
    expect(getDebtReminderTemplate('store-2')).toBe(DEBT_REMINDER_DEFAULT_TEMPLATE)
  })

  it('requires all fixed data tokens', () => {
    expect(validateDebtReminderTemplate('مرحباً {customerName}')).toContain('المتغيرات الثابتة')
  })

  it('rejects unsupported placeholders so no raw token reaches a customer', () => {
    expect(validateDebtReminderTemplate('مرحباً {customerName} {storeName} {balance} {unknown}')).toContain('غير مدعوم')
  })

  it('rejects excessively long reminder text', () => {
    expect(validateDebtReminderTemplate(`{customerName} {storeName} {balance} ${'كلمة '.repeat(110)}`)).toContain('500 حرف')
  })

  it('fills the fixed tokens without changing the merchant wording', () => {
    expect(buildDebtReminderMessage('أهلاً {customerName}، من {storeName}: {balance}', {
      customerName: 'أحمد', storeName: 'متجر النور', balance: '5,000 ر.ي',
    })).toBe('أهلاً أحمد، من متجر النور: 5,000 ر.ي')
  })
})
