/** Optional descriptive metadata; never used in financial arithmetic. */
export const DEBT_NOTE_MAX_LENGTH = 500

export function hasInvalidDebtNoteControls(note: string): boolean {
  return Array.from(note).some(character => {
    const code = character.charCodeAt(0)
    return code <= 8 || code === 11 || code === 12 || (code >= 14 && code <= 31) || code === 127
  })
}

export function normalizeDebtNote(value: unknown): string | undefined {
  if (value == null) return undefined
  if (typeof value !== 'string') throw new Error('ملاحظة الدين غير صالحة')
  const note = value.trim()
  if (note.length > DEBT_NOTE_MAX_LENGTH || hasInvalidDebtNoteControls(note)) throw new Error('ملاحظة الدين غير صالحة أو طويلة جداً')
  return note || undefined
}
