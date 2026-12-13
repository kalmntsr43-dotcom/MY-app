# Stage 3 — financial and operational clarity (partial)
Baseline cb835fba2c69c19ef144d71f052286350e0ebc7a. Stage 2 accepted with E07/E09 residuals deferred to Stage 5. No production migration, deployment, account or permission change.
- E04: observe committed IndexedDB changes using Dexie liveQuery and refresh on Aden day rollover; keep the original report computation.
- E06: single inventory classifier: active positive low, empty <=0, attention = union; variants can flag a nonempty parent; stock value remains the existing aggregate, never double-counted.
- E14/E17: inline person creation uses existing zero-balance customer/supplier domain functions; no new party type. Existing permission checks and shared action lock retained. Distinct names for new people, existing selection preserved.
- E15/E16: neutral independent balance label across screen, print, PDF and supplier statement. Original financial operation 'opening' and referenceId unchanged; do not infer historical origin, loan, or invoice.
- E21: same existing per-store/device report details storage key shared between settings, reports and home; default hidden; not a cross-device sync preference.
- E13 remains blocked: Debt has no note field, apply_opening_debt_sync_event inserts no note, so local-only note would be silently lost. Requires additive nullable column, RPC validation/retry compatibility, snapshot/change-feed/backup preservation, old-client compatibility and isolated SQL + two-device tests before enabling. No financial semantics or live DB changed. Supabase CLI unavailable locally; do not claim note implemented.
- Tests pending until exact commit CI verified. Stage 4 not started.

CI first pass: existing static navigation assertion still expected only low stock; updated to verify attention (low + empty). Browser clarity scenario passed. The first corrected run found an added ref-prop mutation warning; keep lock ownership in DebtScreen via acquire/release callbacks rather than mutating a child prop. Re-test exact final commit.
