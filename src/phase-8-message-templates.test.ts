import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  MESSAGE_TEMPLATE_DEFAULTS,
  emptyMessageTemplateWorkspace,
  getMessageTemplateTokens,
  getMissingMessageValues,
  readMessageTemplateWorkspace,
  renderMessageTemplate,
  saveMessageTemplate,
  validateMessageTemplate,
} from './domain/messageTemplates'

describe('phase 8 message templates', () => {
  const storageValues = new Map<string, string>()

  beforeEach(() => {
    storageValues.clear()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storageValues.get(key) ?? null,
      setItem: (key: string, value: string) => storageValues.set(key, value),
    })
  })

  it('provides the four practical Arabic starter templates', () => {
    expect(MESSAGE_TEMPLATE_DEFAULTS.map((item) => item.category)).toEqual([
      'debt_reminder', 'payment_thanks', 'order_status', 'general_notice',
    ])
  })

  it('finds unique supported placeholders', () => {
    expect(getMessageTemplateTokens('{customerName} {storeName} {customerName}'))
      .toEqual(['customerName', 'storeName'])
  })

  it('renders values and clearly marks missing values', () => {
    expect(renderMessageTemplate('أهلاً {customerName} من {storeName}', {
      customerName: 'أحمد', storeName: 'البقالة',
    })).toBe('أهلاً أحمد من البقالة')
    expect(renderMessageTemplate('أهلاً {customerName}', {})).toBe('أهلاً 【اسم العميل】')
  })

  it('requires values for every placeholder used by the draft', () => {
    expect(getMissingMessageValues('{customerName} {balance}', { customerName: 'أحمد' }))
      .toEqual(['balance'])
  })

  it('rejects unknown tokens and empty or oversized templates', () => {
    expect(validateMessageTemplate({ title: 'قالب', category: 'general_notice', body: 'مرحباً {unknown}' })).toContain('غير مدعوم')
    expect(validateMessageTemplate({ title: ' ', category: 'general_notice', body: 'نص' })).toContain('اسماً')
    expect(validateMessageTemplate({ title: 'قالب', category: 'general_notice', body: ' ' })).toContain('نص الرسالة')
    expect(validateMessageTemplate({ title: 'قالب', category: 'general_notice', body: 'س'.repeat(1001) })).toContain('1000')
    expect(validateMessageTemplate({ title: 'قالب', category: 'general_notice', body: 'مرحباً {customerName' })).toContain('غير مكتملة')
  })

  it('saves and updates custom templates locally without changing defaults', () => {
    const saved = saveMessageTemplate('store-a', emptyMessageTemplateWorkspace(), {
      title: 'رسالة خاصة', category: 'general_notice', body: 'مرحباً {customerName}',
    }, undefined, '2026-12-09T00:00:00.000Z')
    expect(saved.templates).toHaveLength(1)
    const updated = saveMessageTemplate('store-a', saved, {
      title: 'رسالة معدلة', category: 'general_notice', body: 'أهلاً {customerName}',
    }, saved.templates[0].id, '2026-12-10T00:00:00.000Z')
    expect(updated.templates).toHaveLength(1)
    expect(updated.templates[0].title).toBe('رسالة معدلة')
    expect(readMessageTemplateWorkspace('store-a').templates[0].body).toBe('أهلاً {customerName}')
    expect(readMessageTemplateWorkspace('store-b').templates).toHaveLength(0)
  })

  it('does not silently replace corrupted local template data', () => {
    localStorage.setItem('daftar-message-templates-v1:store-a', '{broken')
    expect(() => readMessageTemplateWorkspace('store-a')).toThrow(/تالف/)
  })

  it('does not permit editing a built-in template as if it were a saved custom template', () => {
    expect(() => saveMessageTemplate('store-a', emptyMessageTemplateWorkspace(), {
      title: 'قالب', category: 'general_notice', body: 'نص',
    }, 'builtin-general-notice')).toThrow(/غير موجود/)
  })
})
