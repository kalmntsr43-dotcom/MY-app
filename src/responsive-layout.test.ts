import { describe, expect, it } from "vitest";

const sourceFiles = import.meta.glob(
  ["./DaftarAlMahallMobile.tsx", "./index.css"],
  { eager: true, query: "?raw", import: "default" },
);
const appSource = sourceFiles["./DaftarAlMahallMobile.tsx"] as string;
const globalStyles = sourceFiles["./index.css"] as string;

describe("responsive layout regression contracts", () => {
  it("keeps desktop navigation hidden below the medium breakpoint", () => {
    expect(appSource).toMatch(
      /<nav className="hidden md:block[^"]*">/,
    );
  });

  it("keeps the fixed bottom navigation exclusive to mobile widths", () => {
    expect(appSource).toMatch(
      /<nav aria-label="التنقل الرئيسي" className="md:hidden fixed inset-x-0 bottom-0/,
    );
  });

  it("preserves the mobile navigation safe-area inset and bottom clearance", () => {
    expect(appSource).toContain("pb-[env(safe-area-inset-bottom)]");
    expect(appSource).toMatch(/!pb-24 md:!pb-4/);
    expect(globalStyles).toContain("padding-bottom: env(safe-area-inset-bottom)");
  });

  it("keeps the application usable from narrow 320px screens without a forced desktop width", () => {
    expect(globalStyles).toMatch(/body\s*\{[^}]*min-width:\s*320px/s);
    expect(appSource).not.toMatch(/min-w-\[\s*9\d{2}px\s*\]/);
    expect(appSource).not.toContain("min-w-[980px]");
    expect(appSource).toContain("w-full min-w-0 mx-auto");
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
