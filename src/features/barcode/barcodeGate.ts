export interface CameraBarcodeGate {
  lastValue: string
  emptyFrames: number
}

export function acceptCameraBarcode(
  value: string | null | undefined,
  gate: CameraBarcodeGate,
  requiredEmptyFrames = 3,
): { accepted: boolean; next: CameraBarcodeGate } {
  const clean = value?.trim() ?? ''
  if (!clean) {
    const emptyFrames = gate.emptyFrames + 1
    return {
      accepted: false,
      next: emptyFrames >= Math.max(1, requiredEmptyFrames)
        ? { lastValue: '', emptyFrames: 0 }
        : { ...gate, emptyFrames },
    }
  }
  if (clean === gate.lastValue) {
    return { accepted: false, next: { lastValue: clean, emptyFrames: 0 } }
  }
  return { accepted: true, next: { lastValue: clean, emptyFrames: 0 } }
}
