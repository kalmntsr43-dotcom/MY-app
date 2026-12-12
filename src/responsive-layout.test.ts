import { describe, expect, it } from 'vitest'

const sourceFiles = import.meta.glob(['./ShopWorkspace.tsx', './components/useDialogFocus.ts'], {
  eager: true,
  query: '?raw',
  import: 'default',
})
const workspace = sourceFiles['./ShopWorkspace.tsx'] as string
const dialog = sourceFiles['./components/useDialogFocus.ts'] as string

describe('active ShopWorkspace responsive layout contracts', () => {
  it('keeps the desktop sidebar hidden below the large breakpoint', () => {
    expect(workspace).toMatch(/workspace-sidebar[^"]*hidden[^"]*lg:flex/)
  })

  it('keeps the fixed bottom navigation exclusive to mobile widths', () => {
    expect(workspace).toMatch(/aria-label="التنقل السريع" className="mobile-bottom-nav[^"]*lg:hidden/)
  })

  it('preserves mobile safe-area inset and page-content clearance', () => {
    expect(workspace).toContain('pb-[max(env(safe-area-inset-bottom),8px)]')
    expect(workspace).toContain('pb-24 lg:pb-8')
  })

  it('keeps the main workspace fluid and bounded on wide screens', () => {
    expect(workspace).toContain('min-w-0 flex-1')
    expect(workspace).toContain('max-w-[1600px]')
    expect(workspace).toContain('w-[272px]')
  })

  it('provides comfortable touch targets for primary navigation and actions', () => {
    expect(workspace).toContain('min-h-14')
    expect(workspace).toContain('min-h-12')
  })

  it('marks the active route in both desktop and mobile navigation', () => {
    expect(workspace).toContain('workspace-nav-link')
    expect(workspace).toContain('mobile-nav-link')
    expect(workspace).toContain('({ isActive }) =>')
    expect(workspace).toContain("end={item.to === '/'}")
  })

  it('contains keyboard focus inside the more menu and restores it on close', () => {
    expect(workspace).toContain('useDialogFocus(moreVisible')
    expect(workspace).toContain('() => moreTriggerRef.current')
    expect(dialog).toContain("event.key === 'Escape'")
    expect(dialog).toContain('items.includes(document.activeElement as HTMLElement)')
    expect(dialog).toContain('previousFocus.focus({ preventScroll: true })')
    expect(dialog).toContain('(controls()[0] ?? dialog).focus')
  })
})
