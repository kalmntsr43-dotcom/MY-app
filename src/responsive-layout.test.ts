import { describe, expect, it } from 'vitest'

<<<<<<< HEAD
const sourceFiles = import.meta.glob('./ShopWorkspace.tsx', {
  eager: true,
  query: '?raw',
  import: 'default',
})
const workspace = sourceFiles['./ShopWorkspace.tsx'] as string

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
    expect(workspace).toContain("event.key === 'Escape'")
    expect(workspace).toContain('focusIsInsideDialog')
    expect(workspace).toContain('moreTriggerRef.current?.focus()')
    expect(workspace).toContain('moreCloseRef.current?.focus()')
  })
})
=======
const workspaceFiles = import.meta.glob("./ShopWorkspace.tsx", {
  eager: true,
  query: "?raw",
  import: "default",
});
const styleFiles = import.meta.glob("./index.css", {
  eager: true,
  query: "?raw",
  import: "default",
});
const workspaceSource = workspaceFiles["./ShopWorkspace.tsx"] as string;
const styleSource = styleFiles["./index.css"] as string;

describe("active workspace responsive layout contracts", () => {
  it("keeps desktop sidebar hidden until the large breakpoint", () => {
    expect(workspaceSource).toMatch(
      /className="workspace-sidebar[^"]*hidden[^"]*lg:flex"/,
    );
  });

  it("keeps fixed bottom navigation exclusive to mobile widths", () => {
    expect(workspaceSource).toMatch(
      /className="mobile-bottom-nav fixed[^"]*lg:hidden"/,
    );
  });

  it("preserves mobile safe-area inset and content clearance", () => {
    expect(workspaceSource).toContain(
      "pb-[max(env(safe-area-inset-bottom),8px)]",
    );
    expect(workspaceSource).toContain("pb-24 lg:pb-8");
  });

  it("keeps the main layout fluid without forcing a desktop minimum width", () => {
    expect(workspaceSource).toContain("max-w-[1600px]");
    expect(workspaceSource).toContain("min-w-0 flex-1");
    expect(workspaceSource).not.toMatch(/min-w-\[\s*9\d{2}px\s*\]/);
  });

  it("keeps primary workspace navigation and global fields at 48px", () => {
    expect(styleSource).toContain(".workspace-nav-link { min-height: 48px; }");
    expect(styleSource).toContain("min-height: 48px;");
    expect(workspaceSource).toContain("min-h-14");
  });

  it("keeps the desktop content bounded instead of stretching indefinitely", () => {
    expect(workspaceSource).toContain("max-w-[1600px]");
    expect(workspaceSource).toContain("min-w-0");
  });
});
>>>>>>> origin/feature/phase-7-restaurant-orders-2026-12-09
