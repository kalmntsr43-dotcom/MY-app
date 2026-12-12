import { useEffect, useEffectEvent } from 'react'

const dialogStack: HTMLElement[] = []
let originalBodyOverflow = ''

export function useDialogFocus(
  openKey: string | null,
  getDialog: () => HTMLElement | null,
  onEscape: () => void,
  getPreviousFocus?: () => HTMLElement | null,
) {
  const resolveDialog = useEffectEvent(getDialog)
  const dismiss = useEffectEvent(onEscape)
  const resolvePreviousFocus = useEffectEvent(() => getPreviousFocus?.())
  // The key identifies the dialog session; callbacks read the latest committed state.
  useEffect(() => {
    if (!openKey) return
    const dialog = resolveDialog()
    if (!dialog) return
    const previousFocus = resolvePreviousFocus() ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null)
    if (dialogStack.length === 0) originalBodyOverflow = document.body.style.overflow
    dialogStack.push(dialog)
    document.body.style.overflow = 'hidden'
    const controls = () => Array.from(dialog.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], summary, [contenteditable="true"], [tabindex]')).filter(element => element.tabIndex >= 0 && !element.matches(':disabled') && element.getClientRects().length > 0 && getComputedStyle(element).visibility === 'visible' && !element.closest('[inert]'))
    ;(controls()[0] ?? dialog).focus({ preventScroll: true })
    const onKeyDown = (event: KeyboardEvent) => {
      if (dialogStack[dialogStack.length - 1] !== dialog || event.defaultPrevented || event.isComposing) return
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        dismiss()
        return
      }
      if (event.key !== 'Tab') return
      const items = controls()
      const first = items[0]
      const last = items[items.length - 1]
      if (!first || !last) { event.preventDefault(); dialog.focus(); return }
      if (!items.includes(document.activeElement as HTMLElement) || (event.shiftKey && document.activeElement === first) || (!event.shiftKey && document.activeElement === last)) {
        event.preventDefault()
        ;(event.shiftKey ? last : first).focus()
      }
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('keydown', onKeyDown, true)
      const index = dialogStack.lastIndexOf(dialog)
      const wasTop = index === dialogStack.length - 1
      if (index >= 0) dialogStack.splice(index, 1)
      if (dialogStack.length === 0) document.body.style.overflow = originalBodyOverflow
      if (!wasTop) return
      const nextDialog = dialogStack[dialogStack.length - 1]
      if (previousFocus?.isConnected && (!nextDialog || nextDialog.contains(previousFocus))) {
        previousFocus.focus({ preventScroll: true })
      } else if (nextDialog?.isConnected) {
        nextDialog.focus({ preventScroll: true })
      }
    }
  }, [openKey])
}
