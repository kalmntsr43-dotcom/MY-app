# Stage 5 — Offline durability, synchronization and recovery
Status: OPEN — first remediation checkpoint; acceptance not yet established.
Baseline: 9de66ca35427a81d4d4838da8b82d662775e45a5. Prior Stage 4 CI: 48832522556, all three jobs reported success.
Live Supabase project verified ACTIVE_HEALTHY; read-only RPC inventory confirmed existing sync wrappers and snapshot functions. No live writes or migration required for this client-only patch.

## Scope
Reuse IndexedDB/Dexie, durable intents, outbox, leases, causal dependencies, entity mappings, snapshots, incremental feed, employee and restaurant sync, and existing backup/recovery paths. Verify actual coverage before adding functionality.
Acceptance: offline local atomic persistence, retries after interruption/lost acknowledgement, idempotency, causal ordering, conflict retention/resolution, independent browser contexts and multi-device convergence, portable and same-device backup and safe legacy recovery, tenant/role isolation and full regression/isolated SQL checks. Physical devices and general security/release acceptance remain separate.

## First verified gap and remediation
The no-cursor preflight counted older tables but omitted product variants, four employee tables and durable operation intents. Hydration checked variants and employee tables but omitted operation intents. Include these records in preflight, and include intents in the atomic hydration transaction and empty-store check. Preserve existing records and stop before remote RPC on preflight failure. Seven regression cases added (six preflight tables, one hydration intent).
Git-triggered Vercel deployments disabled through root vercel.json git.deploymentEnabled=false until release is authorized. Existing baseline commit had three Vercel rate-limit failures. Actual project settings are not accessible from this connection; verify deployment statuses after push.

## Remaining gates
- Audit and test queue leases, causal ordering, feed cursor/pagination and snapshot recovery.
- Audit automatic retry and conflict resolution across financial/catalog/employee/restaurant paths.
- Verify safe legacy import/relink, backup integrity and restoration across device identities.
- Run independent browser contexts through offline/reconnect and multi-device conflicts with isolated backend, then full CI and read-only live schema comparison.
- No live test records, no new branch, no Vercel release. Do not close Stage 5 until scoped acceptance passes.

## Second remediation checkpoint
- The first Stage 5 run 48833853391 passed validate (tests/lint/build) and browser-stage3; database integration was still running when checked.
- Bounded feed download now returns a complete prefix at the page/transaction limit instead of discarding all progress. Worker atomically applies each revision and reports remaining work for the existing periodic retry; pending_link is not finalized while additional pages remain. Reject oversized and prematurely final pages; allow progressing short pages during concurrent server commits.
- Revalidate the lease immediately before an RPC, including later batch events whose initial lease may expire during earlier requests. Preserve queued event on stale lease.
- Keep terminal conflicts visible in the workspace even when unrelated pulls succeed. No silent discard or automatic conflict resolution.
- Five new regression cases added (four feed and one batch lease); results pending. UI changes require browser acceptance. No new SQL migration or live writes.

## Third checkpoint — dedicated real-backend browser acceptance
First package run 48833853391: all three jobs passed. Second package run 48834451975: validate passed, other jobs pending when checked.
Added isolated browser integration to Quality checks database job: creates only disposable local Auth identity and store, uses two independent browser contexts against real local Supabase, records expense offline, verifies durable local record and outbox through reload, deliberately drops committed RPC response, retries original key, checks one cloud expense and equal cash/cursors, tests reverse direction and same-device archive identity. This is an automated browser integration, not physical handset or offline cold-start PWA acceptance. Results pending. Existing portable archive cloud relink remains design-only; never replay historical ledgers automatically. Employee and restaurant cloud-only flows and full conflict/legacy import acceptance remain open.

## Fourth remediation checkpoint — repeat device restoration
The workspace previously used a constant snapshot key per user/store, although the server tombstones completed requests. Fresh restoration now obtains a unique request key per attempt; the separate durable first-link key is unchanged. The browser integration uses the same generator. Hydration now atomically refuses to replace a pre-existing cursor even if no business rows are present. Added two regression tests.
Verified outstanding restrictions: App.tsx requires successful live account access verification on cold start; ShopWorkspace also checks live active memberships. Existing open workspace supports local domain writes offline, but the production cold-start path is not offline-ready. Do not bypass entitlement, tenant, or role controls by trusting arbitrary local cache. A bounded server-authorized offline entitlement/membership policy and tested revocation/reconnect path are required. The documented portable cloud continuation protocol (F14-46) remains design-only. These are real closure blockers; Stage 5 remains open. No SQL or live writes for this checkpoint.

## Fifth remediation checkpoint — preserve current queued work during recovery
Same-device recovery previously cleared all current tables after confirmation, even when an older archive omitted newer pending events or intents. Add an atomic guard before any clear: reject live processing leases and any current outbox/intent record absent or changed in the archive. This deliberately favors preservation; users must export current state and reconcile before a destructive replacement. Three regression cases added: newer event, newer intent, active lease. Update confirmation text. No live writes or schema migration.

## Real backend acceptance — failure observed, not closed
Runs 48834834241 and 48835045789 reached the new Stage 5 browser scenario but failed at the first retry from device A after the deliberately dropped expense response. The preceding assertions prove offline local durability, reload, archive identity checks, actual remote commit and successful device B pull. They do not prove successful replay on A. Add sanitized outbox diagnostics at the point of failure and explicitly remove interception before retry; do not weaken assertions, change the idempotency key, or suppress the failure. Investigate lastError and retry eligibility on next run. Stage 5 remains open.

## Sixth checkpoint — financial causal ordering and terminal conflict fencing
Extend existing durable causal predecessor derivation to cash-affecting events and day-close barriers. Insertion order in the local transaction is authoritative even if clock values tie or move backward. A later cash event or close cannot overtake a prior unacknowledged cash posting; unrelated contacts and stores remain independent. Existing catalog lifecycle barriers remain unchanged. New dependency edges apply only to newly enqueued records; do not guess historical ordering for old archives. Also prevent reclaim of terminal conflict rows carrying malformed legacy lease metadata. Added three regression tests. No database migration or live writes; acceptance pending.

## Retry diagnosis — distinguish test timing from application failure
Run 48835623248 logs show both sync calls at 17:25:16 with the same pending event, attempts=1, nextAttemptAt=17:25:18.347Z, and unchanged first network error. The second call occurred before eligibility; there is no evidence of a second RPC failure. Fix the test to await resolved IndexedDB state via bounded Node polling and explicitly assert eligibility before retry. Do not force timestamps, alter the backoff, or change the idempotency key. Full real-backend replay and convergence assertions remain unchanged; results pending.

## Seventh checkpoint — real backend acceptance passed; catalog replay candidate
Run 48836236727 passed validate, browser-stage3 and database-integration, including the dedicated Stage 5 two-device scenario: offline expense, reload, dropped committed response, actual backoff, same-key retry, exactly one cloud expense, equal cash/cursors, reverse-direction customer sync and cross-device archive rejection. The earlier failures were premature test retry timing, not a demonstrated financial RPC replay defect.
Read-only inspection of the live catalog optimistic guard confirms it compares the base before consulting the existing delegate receipt. A committed edit whose response was lost can therefore be misclassified as stale. Prepare candidate preserving auth/tenant checks, product lock and the delegate's exact request-hash validation; consult committed receipt before comparing current base. Add isolated pgTAP regression for replay after a newer edit, changed-content same-key rejection, no overwrite, one receipt. CI generates a migration with the Supabase CLI in its disposable checkout; candidate is not yet a repository migration or a live change. Promote only after clean isolated gates, then verify live function and privilege parity. No live test records.

## Eighth checkpoint — conflict resolution safety
Limit catalog keep-local/keep-remote choices to explicit optimistic-base conflicts; permanent validation failures and unknown outcomes remain visible through the existing general conflict count but are not silently discardable. Validate returned server identity, recheck unchanged event inside the local transaction, and refuse keep-remote if another pending/conflict event references the product or its causal predecessor. This prevents replacing stock values while a local sale or other dependent operation still exists. Two regression tests added. No database changes for this client-only checkpoint.

Catalog candidate run 48836879979 generated supabase/migrations/20261211172958_stage5_catalog_receipt_before_guard.sql in the disposable checkout; validation and browser-stage3 succeeded. Database test stopped at an invalid dollar-quote delimiter in the newly added test file, not a demonstrated candidate runtime failure. Correct the test quoting and rerun; no live application. The generated timestamp precedes the repository's synthetic Stage 4 versions; promotion must preserve validated ordering and document the live migration ledger mapping.

## Ninth checkpoint — real catalog conflict and edit identity acceptance
Replace timestamp-derived product create/update/archive event keys for new records with random UUID suffixes. Durable queued keys remain unchanged; two independent edits at the same clock instant cannot collide. Add regression for same-instant edits. Expand the real-backend two-device browser scenario: offline price edit vs newer device price, durable business conflict and pinned local value, explicit keep-remote resolution, then dropped acknowledgement of an accepted catalog edit followed by a different device update and original-key retry. Assert server and both devices converge to the newer price. Candidate SQL must be installed only in the isolated checkout until tests pass. No live migration or test data yet.
