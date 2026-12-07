# Phase 5 — Unified workspace and operational modules

- Date: 2026-12-07
- Branch: development/yer-only-greenfield
- Status: IN PROGRESS — modular workspace activated and route-level code splitting implemented; screen-by-screen workflow and usability acceptance remain open.
- Goal: make the application feel like one coherent, professional shop-management app rather than a collection of disconnected screens.

## Why this phase starts here

The repository already contains dedicated feature screens backed by the typed domain layer and IndexedDB (Dexie): onboarding, quick sale, products, purchases, inventory, debts, cash, returns, reports and settings. However, the actual application entry point was mounting the older single-file `DaftarAlMahallMobile` interface. The dedicated feature screens therefore were not the live application.

The owner has explicitly allowed replacing the old interface when doing so produces a substantially better result. The active application now mounts the modular workspace after the existing access gate. The old component remains in the repository for reference during the transition; it is no longer the active screen.

## First implementation slice

1. Added `src/ShopWorkspace.tsx` as the active Arabic RTL workspace.
2. Added responsive navigation: a clear desktop sidebar and a compact mobile bottom bar with secondary sections grouped under “المزيد”.
3. Connected the existing feature screens to real routes:
   - Quick sale
   - Products
   - Purchases and suppliers
   - Inventory and stock count
   - Customer and supplier debts
   - Cash and expenses
   - Returns
   - Reports
   - Settings and backup
4. Connected first-run onboarding to the local Dexie store. The active store is restored on the same device after reload.
5. Kept the existing access gate in front of the workspace.
6. Kept the old localStorage-based interface in source control but removed it from the active render path. No live customer data exists, and no automatic legacy-data migration is attempted in this development transition.
7. Added route-level lazy loading for onboarding and operational screens. The workspace shell dropped from a 740 KB bundled chunk to approximately 110 KB; each feature screen now loads on demand.
8. Deferred the ZXing camera decoder download until the cashier explicitly opens camera scanning, reducing the scanner UI chunk to about 4 KB while keeping the decoder in a separate on-demand chunk.

## Product and data constraints

- Arabic RTL and mobile-first remain mandatory.
- Money remains integer Yemeni riyals (ر.ي); no foreign currency or decimal amounts.
- The current feature screens use browser-local IndexedDB. This is not yet a multi-device cloud database.
- Supabase schema, RLS, authentication and tenant isolation remain out of scope for this phase and must be handled in the planned database/security phase.
- Never claim local browser data is synced, backed up remotely, or safe from device loss.
- No production deployment or merge to the default branch.

## Acceptance criteria

- First-run setup creates a store and the workspace opens without a reload.
- Reload restores the selected store and opens the workspace.
- Mobile navigation exposes the four most-used destinations and keeps secondary tools discoverable.
- Desktop navigation exposes all operational areas without horizontal scrolling.
- Every route loads its intended feature screen and preserves the active store.
- Purchase, stock, debt, cash, returns and report workflows agree with the domain operations and do not silently diverge.
- Keyboard accessibility, visible focus, readable Arabic labels, touch target sizes and loading/error/empty states are verified.
- A full end-to-end smoke test is completed on mobile and desktop before this phase is marked complete.

## Verification so far

- The modular workspace and route-split build passed CI run 464: 19 test files and 133 tests, TypeScript and production build. The resulting workspace shell is about 110 KB (35 KB gzip); the camera decoder is deferred to an on-demand chunk.
- Purchase draft helpers add tests for multi-line totals, safe-integer boundaries, default full-cash settlement, partial supplier credit and invalid payment amounts.
- The camera gate helper has tests for sequential products, duplicate-frame suppression and re-reading the same item after it leaves view.
- Product-domain tests cover separate unit/carton barcode storage and duplicate prevention. POS barcode lookup tests confirm carton codes select carton sales and unit codes select the base unit.
- Physical scanner, browser and complete purchase UI acceptance remain open; CI is not a substitute for device testing.

## Next engineering work

1. Continue CI verification after each module-level change and fix every compile/build/test regression.
2. Exercise onboarding and store restoration.
3. Verify multi-line purchases end-to-end so every purchase line updates stock, weighted stock value, last-known cost, supplier balance and cash/debt consistently.
4. Review inventory and returns as a linked ledger, not isolated forms.
5. Improve mobile navigation, hierarchy, spacing and empty states based on real screenshots/device checks; verify the dashboard figures against known sample transactions.
6. Add route-level and workflow-level automated tests where the existing test environment permits.
