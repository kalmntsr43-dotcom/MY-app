/** Optional descriptive metadata; never used in financial arithmetic. */
export const DEBT_NOTE_MAX_LENGTH = 500

export function normalizeDebtNote(value: unknown): string | undefined {
  if (value == null) return undefined
  if (typeof value !== 'string') throw new Error('ملاحظة الدين غير صالحة')
  const note = value.trim()
  if (note.length > DEBT_NOTE_MAX_LENGTH || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(note)) throw new Error('ملاحظة الدين غير صالحة أو طويلة جداً')
  return note || undefined
}
