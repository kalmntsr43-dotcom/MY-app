# Phase 3.4 — Desktop and wide-screen responsive layout

Date: 2026-12-07
Branch: `development/yer-only-greenfield`
Backup branch: `backup/stage-3-4-before-desktop-responsive-2026-12-07`
Base commit: `93a5df82665e5bdb9ec238536c10bda6b7d504ac`

## Review findings

- Desktop/tablet navigation already uses the `md` breakpoint, while the fixed bottom navigation is limited to `md:hidden`.
- The authenticated application header and desktop navigation were constrained to `max-w-6xl`, even when the optional desktop layout mode was enabled.
- The main content could expand without a deliberate upper bound in desktop mode, and its horizontal padding was not scaled consistently for wider viewports.

## Implemented

- Aligned the header and desktop navigation to a shared `1600px` maximum content width.
- Added responsive horizontal gutters to those shared navigation containers.
- Changed desktop layout mode from unbounded content width to a controlled `1600px` maximum, with wider-screen padding.
- Kept the standard layout at `max-w-6xl` to preserve a comfortable reading width.
- Made the main content explicitly `min-w-0` and scaled its horizontal padding across breakpoints to prevent flex/grid overflow.
- Preserved the existing navigation breakpoints: desktop/tablet navigation at `md` and mobile bottom navigation below `md`.

## Safety of scope

- No sale, inventory, debt, expense, invoice, or reporting calculations were changed.
- No localStorage keys, persisted data formats, access checks, or database behavior were changed.
- No fixed minimum width such as `min-w-[980px]` was introduced.
- No merge to the default branch and no production deployment were performed.

## Verification

Automated CI is required after this commit. Physical device and viewport testing remains part of Phase 3.5.
