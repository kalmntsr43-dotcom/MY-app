# Phase 10 production migration application record — 2026-12-10

## Scope and explicit owner confirmations

The project owner confirmed on 2026-12-10:
- Supabase Data API exposed schemas are limited to `public` and `graphql_public`; neither `private` nor `phase10_private` is exposed.
- There are no external customer deployments or external customer clients. Existing app links/sessions/builds are private test use only.
- The three Phase 10 migrations are authorized for application to production project `yazhaltlreodwbyeclus`.
- The payroll migration `202612090014_phase6_employee_payroll_ledger.sql` is excluded.
- Do not deploy to Vercel.
- Do not delete, truncate, reset, or otherwise clear any of the eight existing stores or user accounts.

The client inventory statement is recorded as an owner confirmation, not as an independently enumerated device/build inventory.

## Historical migration-source evidence and limitation

The earlier statement that all 11 production-ledger migration sources were absent from GitHub is superseded by the later branch search:
- Candidate files for all 11 production-ledger entries were found in five GitHub branches.
- Ten candidate files use the production ledger's versioned filenames and have matching Git blob SHAs across four inspected refs.
- The repair migration candidate is named `20261209123000_repair_purchase_expiry_and_lock_definer_grants.sql`, while the production ledger records `20261209123050 / repair_purchase_expiry_and_lock_definer_grants`. This 50-second version discrepancy is not renamed or retimestamped.
- Read-only production catalog comparison found all 34 expected indexes, all 10 expected policies, expected columns/constraints/triggers, and expected function privilege state.
- Function-body comparison found 17/18 occurrences matching after whitespace normalization; the remaining earlier function definition is superseded by a later candidate migration, and the current live body matches that later definition.
- The live `post_purchase` function body matches the Git candidate repair body.

The available production migration listing exposes version/name metadata, not the exact historical SQL body or checksum. Catalog state represents the current result, not a preserved copy of every historical migration. Consequently, byte-for-byte historical SQL equivalence—especially for production version `20261209123050`—cannot be certified. No historical SQL was reconstructed, invented, renamed, or retimestamped.

For this authorized test project, the owner accepts the current read-only structural/catalog verification as the basis to proceed despite this historical checksum limitation. This is an explicit, documented risk acceptance; it is not a claim of exact historical source equivalence.

## Production preflight immediately before application

Read-only checks against project `yazhaltlreodwbyeclus` returned:
- PostgreSQL 17.12; project database `postgres`.
- Existing stores: 8.
- Existing snapshot payload rows: 0.
- Schemas `private` and `phase10_private`: both absent.
- `authenticated` currently has effective INSERT on `public.stores`; no alternate table-level or column-level INSERT grant through PUBLIC/inherited roles was detected.
- All seven SECURITY DEFINER functions targeted by migration 100001: `anon` EXECUTE=false and `authenticated` EXECUTE=true.
- Existing legacy RPC `public.create_store_for_current_user(text,text,boolean)` exists.
- New cloud-link RPC does not yet exist.
- Snapshot rows/state tables exist.

These observations satisfy the explicit fail-closed preconditions encoded in migration 100001 and the schema-existence preconditions encoded in migrations 100002 and 10084721.

## Authorized migration order

Apply only these three files, in order:
1. `202612100001_phase10_security_privilege_closure.sql`
2. `202612100002_phase10_snapshot_request_idempotency.sql`
3. `20261210084721_phase10_cloud_link_rpc.sql`

Keep `202612090014_phase6_employee_payroll_ledger.sql` outside this operation.

Migration 100002 contains deletion only of expired snapshot payload rows and the specific snapshot payload after successful completion. It does not delete stores or user accounts. At preflight, snapshot payload count was zero. No store/account deletion, truncation, or reset is authorized.

## Post-application verification to record

After each migration, verify its migration ledger entry. After all three, verify:
- all three migration versions are present;
- `authenticated` has no effective INSERT on `public.stores`;
- `anon` cannot execute the seven targeted SECURITY DEFINER functions while `authenticated` retains EXECUTE;
- schemas `private` and `phase10_private` exist and remain outside the exposed Data API schemas per owner confirmation;
- `public.link_pending_store_for_current_user(uuid,uuid,text,text,boolean,integer)` exists with authenticated EXECUTE;
- the legacy create RPC remains present;
- store count remains 8 and no account/store reset or deletion occurred;
- payroll migration remains excluded.

No Vercel deployment is part of this operation.


## Application result and postflight verification (2026-12-10)

All three authorized migrations were applied successfully to production project `yazhaltlreodwbyeclus`, in the approved order. Supabase returned success for each application.

Recorded production migration ledger versions:
- `20261210100136 / phase10_security_privilege_closure`
- `20261210100140 / phase10_snapshot_request_idempotency`
- `20261210100145 / phase10_cloud_link_rpc`

Postflight read-only verification:
- Existing stores: **8**.
- Auth users currently present: **10**.
- Snapshot payload rows: **0**.
- Schemas `private` and `phase10_private`: both exist.
- `private.store_link_requests` exists.
- `phase10_private.store_snapshot_requests` exists.
- New RPC `public.link_pending_store_for_current_user(uuid,uuid,text,text,boolean,integer)` exists; authenticated EXECUTE=true and anon EXECUTE=false.
- Legacy RPC `public.create_store_for_current_user(text,text,boolean)` remains present.
- Effective authenticated INSERT on `public.stores`: **false**.
- All seven targeted SECURITY DEFINER functions passed the privilege postflight: anon EXECUTE=false and authenticated EXECUTE=true.
- The payroll migration remains excluded from this operation; no payroll migration was applied by these three calls.

No statement in this operation deleted, truncated, or reset `public.stores` or `auth.users`. Migration 100002 contains snapshot-payload cleanup logic only; the preflight snapshot count was zero and postflight remains zero. No Vercel deployment was performed.

The result closes the three Phase 10 production migration applications and their database postflight checks. The historical-source limitation remains accurately documented: current catalog compatibility was accepted by the owner for this test environment, but exact historical SQL/checksum equivalence for production version `20261209123050` is not claimed.


## Transactional production RPC smoke test (2026-12-10)

A database-level smoke test was executed against the production RPCs using an existing blocked, store-less test identity. Inside one PL/pgSQL exception subtransaction, the test temporarily enabled that identity's account-access row, set the Supabase JWT subject claims, then:
1. Called `public.link_pending_store_for_current_user` with a fresh store UUID and idempotency UUID; expected `request_outcome=created`.
2. Repeated the exact same call; expected `request_outcome=replayed` and the same store UUID.
3. Asserted exactly one active owner membership and exactly one completed `private.store_link_requests` record.
4. Called `public.begin_store_snapshot` twice with the same request key; asserted the same snapshot ID was returned and the empty store snapshot contained exactly one row (the store row).
5. Forced a deliberate rollback marker caught by the enclosing PL/pgSQL exception block, rolling back the temporary store, membership, link request, snapshot payload, snapshot request identity, and test-time account-access change.

The smoke-test statement completed without SQL error. A separate post-test read-only query confirmed:
- Stores remained **8**.
- Auth users remained **10**.
- The test identity's account-access status was restored to `blocked`.
- Persisted test link requests for that identity: **0**.
- Persisted test snapshot requests for that identity: **0**.

This validates the live database RPC create/replay path, trigger-created owner membership, and snapshot-request idempotency at the SQL/auth-claim simulation layer. It does **not** constitute a full browser/app test: no real user password/session, Dexie local `pending_link` persistence, frontend navigation, or actual PostgREST network round-trip was exercised. Those client-side steps still require launching the app in the user's local test session and signing in with an eligible test account. No durable test store or request was left behind.
