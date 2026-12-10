# Phase 10 — Legacy store consumer, permissions, and snapshot expiry audit

Date: 2026-12-10  
Audited branch: `feature/phase-10-store-onboarding-2026-12-09`  
Audited commit: `233993bdf8a150600b3dee4dd2042d90226adafe`

Status: **current application source audit completed; live Supabase Data API settings and deployed legacy-client inventory remain unverified.**

No live Supabase connection, SQL query, migration, merge, pull request, or deployment was performed for this audit.

## 1. Current application source: store consumers

The branch tree contains 64 production TypeScript/TSX/JavaScript source files under `src/` (excluding test/spec files). These source files were fetched and checked for:

- PostgREST `.from("stores")`, `.from('stores')`, and template-literal variants.
- Direct store INSERT/upsert/update access through the stores table.
- Calls to the legacy `create_store_for_current_user` RPC.
- Calls to the new `link_pending_store_for_current_user` RPC.
- Snapshot bootstrap RPC calls.

Result:

- No direct `from('stores')` / `from("stores")` data access was found in the production application source. Therefore no current app path was found performing direct INSERT, UPSERT, SELECT, or UPDATE through the stores table.
- No current application source call to `create_store_for_current_user` was found.
- The current first-run wizard obtains the signed-in user ID from the auth session and calls `completeFirstRun`; that function writes the store to local Dexie and enqueues opening events. It does not create the cloud store directly.
- The cloud-link entry point is `src/data/cloudStore.ts`, which calls `link_pending_store_for_current_user`, then `begin_store_snapshot`.
- The general restore path in `src/data/storeSnapshot.ts` uses `begin_store_snapshot`, `read_store_snapshot`, and `finish_store_snapshot`.
- `processStoreSync` in `src/data/syncWorker.ts` gates first-link on the durable setup operation and `pending_link` state. It records the snapshot request start before network calls, persists the snapshot/base-revision checkpoint before draining Outbox, and only marks the store linked after opening Outbox drain and catch-up succeed.

Relevant current paths:
- `src/features/onboarding/FirstRunWizard.tsx`
- `src/domain/setup.ts`
- `src/data/cloudStore.ts`
- `src/data/syncWorker.ts`
- `src/data/storeSnapshot.ts`
- `src/data/workspaceStores.ts`

### Legacy-client limitation

This proves only what is present in this branch's current source tree. It cannot inventory older already-built bundles, cached PWAs, separately distributed APKs, or third-party integrations. Keep the old RPC signature and UUID return type until a deployed-client inventory or a deliberate compatibility sunset is approved.

The current historical database definition of `create_store_for_current_user` is replaced with a stricter compatibility implementation only in the un-applied review draft. The existing applied migration body in the branch's migration history still represents the older behavior. Consequently, old deployed clients that still call the legacy RPC remain a compatibility/security review item; do not assume the direct table INSERT revocation also disables a SECURITY DEFINER RPC.

The draft's replacement legacy RPC is designed to:
- preserve the same function signature and UUID return type;
- serialize requests on the `auth.users` row;
- return the existing store only for one exact active owner association and matching settings;
- reject changed settings, ambiguous/multiple memberships, and inactive memberships for manual recovery;
- continue using the existing owner-membership trigger as the sole membership creator.

## 2. Direct INSERT privilege and final RPC boundary

The current branch migration `202612100001_phase10_security_privilege_closure.sql`:

- revokes effective table INSERT from `authenticated` on `public.stores`;
- verifies no effective table-level or column-level INSERT remains for that role;
- preserves the RLS owner-insert policy as a policy definition, while the SQL privilege boundary prevents direct authenticated INSERT;
- removes diagnosed `anon` EXECUTE privileges from seven SECURITY DEFINER functions while retaining the authenticated grants required by the application.

The local SQL test `supabase/tests/140_account_access_store_gate.test.sql` asserts direct INSERT fails with SQLSTATE `42501` and `permission denied for table stores`.

The proposed cloud-link boundary in `docs/drafts/PHASE-10-PART-2-CLOUD-LINK-RPC-MIGRATION-DRAFT.sql` has the following intended ACL shape:

| Object | Intended access |
|---|---|
| `public.link_pending_store_for_current_user(...)` | SECURITY INVOKER wrapper; EXECUTE authenticated; revoked from PUBLIC/anon |
| `private.link_pending_store_for_current_user_impl(...)` | SECURITY DEFINER, owner postgres, empty search_path; EXECUTE authenticated for wrapper invocation; revoked from PUBLIC/anon |
| `private.store_link_requests` | RLS enabled and forced; no table privileges for PUBLIC/anon/authenticated |
| `private` schema | USAGE authenticated only; no CREATE granted to client roles |
| Direct `INSERT public.stores` | Not granted to authenticated |

The wrapper requires authenticated USAGE on `private` and EXECUTE on the private implementation to call it inside PostgreSQL. That does not require exposing `private` through PostgREST.

The draft intentionally fails closed if a `private` schema already exists. Before turning it into an official migration, inspect the target schema's existence, owner, ACLs, objects, and default privileges using an independently authorized read-only review. Do not remove or replace an existing schema automatically.

## 3. Data API exposure: what is and is not proven

The checked-in `supabase/config.toml` exposes only:

- `public`
- `graphql_public`

The `private` schema is absent from the local Supabase CLI `[api].schemas` list. This is sufficient evidence for the repository's local Supabase configuration.

It does **not** prove the remote Supabase project's Dashboard setting. The actual project's Settings → API → Data API → Exposed schemas value has not been read or verified. Do not claim that production `private` is hidden until a separately authorized read-only Dashboard check confirms it. Never add `private` to exposed schemas to make the RPC callable; the public invoker wrapper is the intended API boundary.

## 4. Snapshot expiry and retry behavior

The historical snapshot migration `202612080022_store_snapshot_rpc.sql` sets a 24-hour TTL. The later incremental-feed migration `20261208191440_store_incremental_change_feed.sql` replaces `begin_store_snapshot` to capture `base_revision` while holding the per-store revision-state row lock across materialization. This provides the intended atomic snapshot/cursor boundary.

The expiry behavior has a known server-side weakness:

1. `begin_store_snapshot` deletes expired rows before looking up the supplied `(store_id,user_id,request_key)`.
2. If the same request key is retried after expiry, the old request row may already be deleted and the function can create a new snapshot with a newer base revision.
3. That can invalidate the original cursor boundary if a client silently treats the new snapshot as a retry of the old one.

Current client mitigation in `src/data/syncWorker.ts`:

- persists `requestStartedAt` locally before the link/snapshot network calls;
- uses the deterministic `link-bootstrap:<setup-idempotency-key>` request key;
- refuses automatic retry at 20 hours, four hours before the server TTL;
- once `snapshotId` and `baseRevision` are durably checkpointed, resumes from that checkpoint/cursor rather than starting a new snapshot;
- preserves local rows and Outbox on expiry/recovery errors.

A SQL test in `src/data/syncWorker.test.ts` covers the 21-hour fail-closed case. The snapshot SQL tests cover paging, same-key replay while unexpired, tenant access, and explicit finish behavior. There is no server-side expired-request tombstone test or migration yet.

### Additional lifecycle observation

The first-link path calls `begin_store_snapshot` to obtain the empty-store proof and base revision, but it does not call `finish_store_snapshot` after the opening Outbox/catch-up completes. The general full-download path does call finish. First-link snapshots therefore remain stored until their TTL and a later `begin_store_snapshot` call performs lazy cleanup. This is bounded by expiry when cleanup runs, but expired rows can remain indefinitely if no later snapshot call occurs. Consider a separately reviewed best-effort finish after successful link completion and/or a controlled retention cleanup mechanism; neither is implemented by this audit.

### Required server-side follow-up

Do not edit the historical snapshot migration. Design a new forward migration after migration-history reconciliation that preserves an idempotency tombstone (or otherwise makes expired same-key retries fail closed) instead of deleting the request identity before replay lookup. Test timeout, expiry, concurrent retries, and cursor continuity locally before approval.

## 5. Release gates

| Gate | Result |
|---|---|
| Current application source has no direct stores-table API access | Passed for the 64 production source files in this branch |
| Current source no longer calls the legacy store-creation RPC | Passed |
| Old RPC compatibility preserved in review draft | Designed; not applied |
| Direct authenticated table INSERT is revoked in branch migrations | Passed in local migration/test workflow |
| New link RPC ACL contract | Passed in isolated local CI for the draft |
| Local CLI excludes `private` from exposed schemas | Passed |
| Remote Supabase Data API excludes `private` | Not verified |
| Legacy deployed bundle/client inventory | Not verified |
| Snapshot expiry server-side tombstone | Not implemented; release follow-up |
| First-link snapshot cleanup | Not implemented; bounded retention follow-up |
| Live migration body/history identity | Still unresolved per migration reconciliation report |

## 6. Explicit boundaries

No live Supabase query or change, no migration push, no linked migration repair, no merge, no pull request, and no deployment were performed or authorized.


## 7. Addendum — production schema exposure and legacy RPC compatibility (2026-12-10)

A separately authorized read-only inspection of production project `yazhaltlreodwbyeclus` and the Supabase Dashboard Data API settings completed after this audit was written.

### Production schema state

- Project status is `ACTIVE_HEALTHY`; the live migration ledger contains 59 entries and ends at `20261209123050`.
- PostgreSQL currently has neither `private` nor `phase10_private`. Since neither schema exists, neither has a current owner, objects, ACLs, or default privileges.
- The Dashboard's Exposed schemas list contains only `graphql_public` and `public` (2 of 2). Neither private schema is exposed. Automatically expose new tables is disabled; Extra search path is `public` and `extensions`.
- No production setting or database object was changed.

This closes the remote Data API exposure check for the present production state. It does not authorize exposing either private schema in the future; the public SECURITY INVOKER wrapper remains the intended API boundary.

### Legacy RPC production baseline and forward compatibility

Read-only catalog inspection confirmed the currently deployed `public.create_store_for_current_user(text,text,boolean)`:

- Owner: `postgres`.
- Returns: `uuid`.
- Security: `SECURITY DEFINER`.
- Function search path: `pg_catalog, public`.
- EXECUTE: `authenticated` only among the inspected client roles; `anon`, `service_role`, and `PUBLIC` do not have EXECUTE.
- Its current body is the legacy implementation that inserts directly into `public.stores`.

The new forward migration preserves the exact three-argument signature and UUID return type and replaces only the function body. Its intended compatibility behavior is covered by `supabase/tests/220_phase10_cloud_link_rpc.test.sql`: a new legacy call returns a UUID; an identical retry returns the same UUID; changed settings fail closed; blocked accounts are rejected. The same authenticated-user row lock is shared with the new link RPC, so the two creation entry points serialize against each other.

This is a tested compatibility design for current database behavior, not proof that all old clients have been found. The branch-source audit found no current production source call to the old RPC, but cached PWAs, APKs, separately shipped bundles, and external integrations remain outside repository evidence. Preserve the old signature and UUID return type; do not disable the old RPC or claim the deployed-client inventory is complete.

### Migration and CI disposition

The draft SQL is now represented as a forward branch migration at `supabase/migrations/20261210084721_phase10_cloud_link_rpc.sql`. The quality-check workflow no longer applies the draft separately; clean local migration reset now applies the official branch migration, followed by the existing database tests and concurrency test. No production migration was run.

Release remains blocked until the new branch-head CI run passes, deployed legacy-client/integration inventory is resolved or explicitly risk-accepted, and the independent production migration-history/body mapping review is complete.