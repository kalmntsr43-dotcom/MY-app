import { describe, expect, it } from "vitest";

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
