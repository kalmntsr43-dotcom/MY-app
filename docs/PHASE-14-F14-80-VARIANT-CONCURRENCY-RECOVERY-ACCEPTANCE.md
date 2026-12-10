# F14-80 — Variant catalog guard, two-session concurrency, and recovery acceptance package

**Disposition: REPOSITORY-ONLY TEST/ACCEPTANCE PACKAGE RECORDED — EXISTING FAIL-CLOSED GUARD PRESERVED — EXECUTION DEFERRED.**

## Scope and invariants

This package continues from F14-79. It does not change `src/domain/`, accounting formulas, SQL/migrations, Supabase, production records, store/account data, `master`, or Vercel. It is a development/acceptance contract, not evidence that concurrency or recovery has passed.

The current product-variant update/archive guard remains mandatory:
- `src/data/syncWorker.ts` must reject `productVariant.updated` and `productVariant.archived` with `product_variant_concurrency_guard_required` before any RPC call.
- `src/data/syncWorker.test.ts` already asserts both events remain durable business conflicts and that the mocked RPC is never called.
- Do not remove the guard, add either event to a permissive dispatch path, or describe variant edit/archive sync as supported until the server has atomic compare-and-swap and durable request replay semantics.
- The current migration `202612090012_product_variant_maintenance.sql` only locks the row; it does not compare an expected base/version and does not persist a replay receipt. A row lock alone is not optimistic concurrency protection.

## Variant update/archive server contract required before re-enablement

A future separately reviewed server implementation must satisfy all of the following in one transaction:
1. Authenticate the caller and enforce active store membership plus owner/manager authorization.
2. Validate a stable event key and canonical request fingerprint.
3. Lock the target variant row and verify store ownership.
4. Compare a complete, explicitly versioned expected base state (prefer a monotonic version; otherwise a precisely defined canonical editable-field snapshot plus server version/timestamp). Stock quantity/value and immutable parent identity must not be editable through this catalog command.
5. If the event key already has a receipt with the same fingerprint, return the original result without repeating effects. Reuse with a different fingerprint must reject explicitly.
6. If the expected base does not match, return a typed conflict without changing the row or receipt as a successful mutation.
7. For archive, enforce the current zero-stock/zero-stock-value rule against the locked row and preserve all existing historical references.
8. Return the stable local/remote identity and resulting version so the client can acknowledge deterministically.
9. Preserve least-privilege grants, fixed search_path, RLS/tenant boundaries, and the existing trigger/change-feed behavior.

Only after migration review, isolated tests, and two-session proof may the client dispatch be reconsidered. No such server change is part of F14-80.

## Two-independent-session PostgreSQL harness

The acceptance runner must use an isolated disposable database and **two independent PostgreSQL connections** (not two calls inside one pgTAP transaction). Each schedule needs explicit barriers so the test proves overlap rather than relying on timing luck.

Harness capabilities:
- Provision a fixture store, owner/manager membership, products/variants, debts/invoices/cash accounts, and clean ledger baselines using test-only identities.
- Open sessions A and B with separate authenticated request contexts and independent transactions.
- Pause each session at controlled points (barrier/advisory test lock or a dedicated test coordinator), release the competing session, then collect both outcomes.
- Record SQLSTATE/error token, operation receipt count, feed transaction/revision count, and before/after ledger aggregates.
- Always rollback fixture setup or drop the disposable database; never point the runner at production.
- Use bounded timeouts and fail with diagnostics rather than silently skipping a blocked session.

Required schedules and assertions:
| Schedule | Controlled overlap | Required result |
|---|---|---|
| Same key, same payload | A and B submit one sale key concurrently | One logical effect/receipt; both obtain the same canonical result |
| Same key, different payload | A and B race with one key and different fingerprints | At most one succeeds; the other gets explicit key-reuse rejection; no second effect |
| Last-unit sale | A and B sell the final available unit with distinct keys | No oversell when negative stock is disabled; one valid commit and one business conflict |
| Sale vs purchase | Both mutate the same product stock | Serialized final quantity/value equals committed movements |
| Damage/count vs sale | Adjustment uses a stale expected quantity while sale commits | Stale adjustment rejects atomically; no partial stock/cash/audit writes |
| Payment vs payment | Two payments target the same remaining debt | Applied total never exceeds debt; cash and party balances reconcile |
| Payment vs return/cancel | Payment races with return/cancellation on the same source invoice/debt | One valid serialized outcome; no duplicate refund or negative balance |
| Multi-product reversed order | A and B submit the same product set in opposite input order | No persistent deadlock; retry retains original event key; totals reconcile |
| Variant stock | Variant sale/return overlaps on the same variant | Variant and parent aggregate quantity/value remain consistent |
| Variant catalog CAS (future server slice only) | A and B edit from the same expected version | Exactly one update wins; the other receives explicit stale-base conflict |
| Long RPC/reclaim | A's worker lease expires while RPC is delayed; B reclaims same event | Server effect occurs once; stale A cannot acknowledge/release B's lease |
| Adjacent feed revisions | Independent transactions commit adjacent revisions | Each revision applies atomically and once; cursor has no gap |

For every financial schedule, compare at least: source invoice/debt state, remaining debt, party balance, cash balance, stock quantity/value, stock/cash movement cardinality, audit/operation receipt cardinality, identity mappings, and store revision cursor. A successful RPC response alone is not an acceptance assertion.

## Client interleaving and recovery acceptance path

The existing client test surfaces should be exercised together after development is complete:
- `src/data/syncOutbox.test.ts`: lease claim/renewal/fencing, durable conflict preservation, same-key enqueue/replay.
- `src/data/syncWorker.test.ts`: lost response after server commit, stable key/payload replay, dependency deferral/resume, variant update/archive zero-RPC guard, and feed progress around durable conflicts.
- `src/data/applyStoreChanges.test.ts` and `src/data/storeHydration.test.ts`: strict variant mapping/reference validation, atomic revision/cursor behavior, and snapshot hydration rejection before writes.
- `src/data/sameDeviceRecoveryBackup.test.ts`: same-device full archive/restore, exact device identity, checksum/table inventory validation, and preservation of operational state.
- Portable transfer remains a distinct workflow; do not transplant device-local mappings, cursors, or active leases to another device.

Required recovery fault points:
1. Server commits an idempotent RPC but the response is lost before local acknowledgement. Recovery must replay the exact event ID/key/payload and receive the original server result without a second logical effect.
2. Browser closes after acknowledgement but before pull. The next sync must resume from the persisted cursor and fetch the missing revision.
3. Browser closes during a multi-change revision. No partial rows or advanced cursor may survive.
4. A stale/expired Outbox lease is reclaimed. The previous token cannot acknowledge, release, or renew the new owner's claim.
5. A durable business conflict remains visible with original identity/payload; unrelated feed changes may apply only under the existing atomic conflict-pinning rules.
6. Same-device recovery archive is restored only to the matching browser/device identity and preserves pending operation identity. A portable transfer must establish a new cloud snapshot/mapping baseline rather than copying source-device mappings.

## Execution order and release gates

1. Keep variant update/archive fail-closed and employee sync disabled.
2. Complete repository implementation and test authoring without modifying `src/domain/`.
3. When all development work is complete, run focused client tests first, then the full validation/CI pipeline.
4. Run the two-session schedules only against a disposable isolated PostgreSQL database with independent connections.
5. Resolve every mismatch and rerun the complete matrix; capture machine-readable results and aggregate reconciliation evidence.
6. Only after all gates pass may a separate release decision authorize merge, production migration review/application, practical two-device acceptance, and finally Vercel deployment.

**Current status:** the client-side zero-RPC variant guard and relevant recovery/interleaving test surfaces already exist. This document makes the missing two-session proof and recovery fault matrix explicit. No tests, lint, typecheck, build, browser, IndexedDB, PostgreSQL, or device execution was performed. Phase 14 remains **NOT VERIFIED / HOLD**.
