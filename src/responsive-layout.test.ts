import { describe, expect, it } from "vitest";

const sourceFiles = import.meta.glob("./DaftarAlMahallMobile.tsx", {
  eager: true,
  query: "?raw",
  import: "default",
});
const appSource = sourceFiles["./DaftarAlMahallMobile.tsx"] as string;

describe("responsive layout regression contracts", () => {
  it("keeps desktop navigation hidden below the medium breakpoint", () => {
    expect(appSource).toMatch(/<nav className="hidden md:block[^"]*">/);
  });

  it("keeps the fixed bottom navigation exclusive to mobile widths", () => {
    expect(appSource).toMatch(
      /<nav aria-label="التنقل الرئيسي" className="md:hidden fixed inset-x-0 bottom-0/,
    );
  });

  it("preserves mobile safe-area inset and content clearance", () => {
    expect(appSource).toContain("pb-[env(safe-area-inset-bottom)]");
    expect(appSource).toMatch(/!pb-24 md:!pb-4/);
  });

  it("keeps the main layout fluid without a forced desktop minimum width", () => {
    expect(appSource).not.toMatch(/min-w-\[\s*9\d{2}px\s*\]/);
    expect(appSource).not.toContain("min-w-[980px]");
    expect(appSource).toContain("w-full min-w-0 mx-auto");
    expect(appSource).toContain("px-3 sm:px-4 lg:px-6");
  });

  it("preserves comfortable touch target heights in primary navigation", () => {
    expect(appSource).toContain("min-h-[44px]");
    expect(appSource).toContain("min-h-[54px]");
  });

  it("keeps the wide desktop layout bounded instead of stretching indefinitely", () => {
    expect(appSource).toContain("max-w-[1600px]");
    expect(appSource).toContain("max-w-6xl");
    expect(appSource).toContain("min-w-0");
  });
});
