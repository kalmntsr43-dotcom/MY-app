# Phase 10 — Local-first store linking implementation plan

Status: DESIGN / IMPLEMENTATION GATE ONLY. No SQL migration, database write, merge, or deployment is authorized by this document.

Target branch: `feature/phase-10-store-onboarding-2026-12-09`

## Confirmed current application behavior

1. `FirstRunWizard` creates a stable local `storeId` and setup `idempotencyKey`, then calls `completeFirstRun`.
2. `completeFirstRun` writes the store and opening business data to Dexie in one transaction. The store is marked `syncStatus: 'pending_link'`; opening products, customers, suppliers, debts, and cash are placed in the durable sync outbox.
3. The setup idempotency key is persisted in the local `operations` table as an opening operation whose `referenceId` is the local store ID. The wizard clears its localStorage draft after local setup succeeds.
4. `ShopWorkspace.loadStore` deliberately allows the owner to keep using a local pending-link store even when membership lookup fails offline.
5. `processStoreSync` currently returns early for `pending_link` stores and leaves all outbox records queued. This is correct before the cloud identity is established.
6. Once a store is changed to `linked`, the current no-cursor bootstrap rejects any non-empty local store or pending outbox. Therefore, merely calling the new RPC and flipping `syncStatus` would strand the opening data and is NOT a valid implementation.
7. `ensureCloudStore` currently supports the existing-store settings UPDATE path and the legacy first-store `create_store_for_current_user` RPC. It does not accept the stable local store ID or the setup idempotency key and is not the pending-local-store linking path.

## Required application flow

### A. Local-first setup remains authoritative

- Keep `completeFirstRun` as the first and only local setup transaction.
- Do not require a network connection to create or reopen the local store.
- Keep the stable local UUID and setup operation idempotency key. Recover the latter from the durable local setup operation by `referenceId = store.id`; do not rely on the wizard draft, because it is intentionally cleared after successful local setup.
- Keep all opening records and outbox entries unchanged until cloud linking succeeds.

### B. Explicit, retryable link coordinator

Add a dedicated `linkPendingLocalStore(storeId)` path; do not overload the existing settings-update behavior in `ensureCloudStore`.

Preconditions:
- Authenticated user exists and equals `store.ownerUserId`.
- Local store exists, is `pending_link`, and has a matching completed setup operation.
- The operation key, local store ID, owner ID, and store settings are validated before any network request.
- If offline, return a clear pending/offline result without changing local data or deleting the setup key.
- Existing cloud membership or ownership must be handled as an explicit conflict/recovery case; never auto-promote, reactivate, or create a second store.

RPC:
- Call `link_pending_store_for_current_user` with the exact stable local store UUID, persisted setup idempotency key, validated name/activity/prevent-negative-stock settings, and protocol version.
- Validate returned store ID, owner ID, active owner membership, and YER currency before changing local link state.
- Treat network timeout as an unknown outcome: retry with the SAME idempotency key and exact same canonical payload. Never mint a new key for a retry.
- Keep `create_store_for_current_user` for compatible legacy clients and the existing explicit legacy path. Do not silently route old callers through a different signature or change their expected UUID result.

### C. Critical post-link synchronization gate

Do NOT set `syncStatus = 'linked'` and then call the current `processStoreSync` unchanged.

The current no-cursor path intentionally rejects non-empty local data. A separate, tested first-link bootstrap must be designed so it:
- Pushes the already committed opening outbox events only after the RPC confirms the same cloud store UUID.
- Preserves dependency order and existing entity-ID mappings/idempotency guarantees.
- Establishes a correct change-feed cursor without skipping concurrent remote changes.
- Does not hydrate a full remote snapshot over the non-empty local store.
- Handles interruption at every boundary (RPC committed / client timed out, some outbox events pushed, all pushed / cursor not stored) and safely resumes.
- Does not duplicate opening balances, products, debts, or cash movements on retry.
- Leaves the local store usable and visibly pending if any stage is incomplete.

The cursor rule is the principal unresolved design decision. Reading a latest revision after pushing is not sufficient unless the server provides an atomic snapshot/cursor boundary or the client performs a safe reconciliation pull that cannot overwrite its local opening data. Resolve this before changing the sync worker.

### D. Trigger points

- Immediately after `completeFirstRun`: attempt linking only if online; offline success remains local and usable.
- On `online`, app resume/visibility, and an explicit retry action: retry pending links before normal store event sync.
- Prevent concurrent link attempts per store within the same tab/device; server idempotency remains authoritative across tabs/devices.
- Surface distinct statuses: local only / waiting for internet / linking / linked / needs account recovery / sync pending / sync conflict.

## Test change required

In `supabase/tests/140_account_access_store_gate.test.sql`, the direct INSERT assertion currently expects the RLS message:
`new row violates row-level security policy for table "stores"`.

After the separately approved direct INSERT privilege revocation, the expected error is:
- SQLSTATE: `42501`
- message: `permission denied for table stores`

Keep the assertion scoped to the direct INSERT privilege boundary. Retain separate assertions proving that expired/blocked users cannot use the authorized RPCs. Do not weaken or remove the RLS/account-access tests. Do not update the assertion as if the ACL change has already been applied; land the test expectation in the same reviewed implementation set as the approved privilege migration.

## Required verification before implementation acceptance

1. Unit tests for setup-operation key recovery, owner mismatch, malformed/missing operation, offline behavior, stable retry key, and payload conflict.
2. RPC contract tests for first create, exact replay, changed-payload replay rejection, existing membership/owned-store recovery, and concurrent requests.
3. Integration tests for: offline local setup -> reconnect -> link -> upload opening outbox -> establish cursor -> pull remote changes.
4. Fault injection after each network/database boundary to prove retries do not duplicate or lose local financial records.
5. Test that legacy `create_store_for_current_user` callers still receive the same UUID contract.
6. Update the store-gate SQL test expectation only alongside the approved ACL change.
7. Run the repository test suite, typecheck, production build, and manual phone/desktop checks on an isolated test database only.
8. Separately reconcile the 51 local migration files against the linked live ledger before generating any official migration filename. Do not repair or mutate the live migration ledger in this task.

## Explicitly out of scope

- No SQL execution or official migration creation in this design-only step.
- No changes to the live Supabase database or migration ledger.
- No merge, deployment, or production release.
- No Phase 9 or Phase 11 work.
