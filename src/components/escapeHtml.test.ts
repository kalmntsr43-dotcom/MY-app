import { describe, expect, it } from 'vitest'
import { escapeHtml } from './escapeHtml'

describe('shared print HTML escaping', () => {
  it('escapes all five HTML-sensitive characters identically in every print view', () => {
    expect(escapeHtml("&<>\u0022'")).toBe('&amp;&lt;&gt;&quot;&#39;')
  })
  it('preserves Arabic text, whitespace and numeric amounts', () => {
    expect(escapeHtml('فاتورة 1,250 ر.ي\n')).toBe('فاتورة 1,250 ر.ي\n')
    expect(escapeHtml('')).toBe('')
  })
  it('treats entity-looking input as literal untrusted text', () => {
    expect(escapeHtml('&lt;script&gt;')).toBe('&amp;lt;script&amp;gt;')
  })
})
