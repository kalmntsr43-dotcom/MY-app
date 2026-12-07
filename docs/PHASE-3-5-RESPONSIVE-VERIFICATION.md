# Phase 3.5 — Responsive and access-gate verification

Date: 2026-12-07
Branch: `development/yer-only-greenfield`
Backup branch: `backup/stage-3-5-before-responsive-regression-tests-2026-12-07`

## Responsive UI inspection

The active UI is `src/DaftarAlMahallMobile.tsx`, loaded lazily by `src/App.tsx`. The app access gate is backed by the configured Supabase access service, so an unauthenticated public preview does not necessarily expose the authenticated business screens for browser testing.

Responsive rules confirmed in the active UI:

- Desktop navigation uses `hidden md:block`.
- Mobile bottom navigation uses `md:hidden` and is fixed to the bottom edge.
- Mobile navigation includes the device safe-area inset.
- Main content reserves additional bottom space on mobile and reduces it at the medium breakpoint.
- Primary navigation controls retain 44px/54px minimum heights.
- Main desktop content is bounded by a 1600px maximum in desktop mode; normal mode remains at max-w-6xl.
- Global body width has a 320px minimum; no 980px forced minimum was found in the active screen.

## Automated regression coverage

Added `src/responsive-layout.test.ts` with six checks covering desktop/mobile navigation breakpoints, safe-area clearance, fluid narrow-screen layout, touch-target heights, and bounded desktop width.

Added `src/accessGuard.test.ts` with six checks covering:
- No device access record.
- Approved device inside its trial period.
- Pending device remains blocked from the app.
- Expired trial is not allowed.
- Unknown access status is rejected.
- New trial requests are created as pending and do not grant immediate access.

## CI verification

Latest verified commit: `0b7640e3601d50632f2f598a7cf307d371b80f24`

GitHub Actions run: https://github.com/kalmntsr43-dotcom/MY-app/actions/runs/47856014534

- 16 test files passed.
- 95 tests passed.
- TypeScript check passed.
- Production Vite build passed.
- PWA service worker and manifest generation passed.

## Visual verification still outstanding

The repository has no browser automation setup, and this work session has no authenticated browser/device session for the protected business UI. Therefore no screenshots or actual browser viewport checks are claimed.

The following visual checks remain required before closing Phase 3.5:

| Target viewport | Required visual checks |
| --- | --- |
| 320 × 700 | No horizontal page overflow; controls remain reachable; bottom navigation does not cover content |
| 360 × 800 | Sale flow and product search remain usable; labels do not collide |
| 390 × 844 | Safe-area spacing; bottom navigation and More menu remain usable |
| 430 × 932 | Wider phone layout does not leave awkward empty gaps |
| 768 × 1024 | Tablet navigation switches correctly; forms and cards use space sensibly |
| 1024 × 768 | Desktop navigation is visible; no forced horizontal scrolling |
| 1366 × 768 | Main content stays readable and bounded |
| 1600 × 900 | Desktop mode uses the available width without stretching cards excessively |

For authenticated business-screen checks, use a dedicated test device/account and non-production sample data. Do not change real store data to conduct layout checks.

## Scope safety

No sale, stock, debt, expense, invoice, or financial calculation code was changed. No storage keys or persisted data were modified. No merge or deployment was performed.
