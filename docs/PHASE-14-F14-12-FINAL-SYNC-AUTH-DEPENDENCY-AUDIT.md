# F14-12 — Final sync, tenant-isolation, authorization and dependency audit

**Branch:** `feature/phase-14-financial-stock-concurrency-2026-12-10`  
**Starting commit:** `d24d18d3a6395dd1af05cd972f3111c0781a9ec7`  
**Fixed master baseline:** `6fb9c4a05ec6709485b6fbd39ad181248fc30252`  
**Scope:** Read-only source and migration review, with documentation closure only.  
**Disposition:** Static audit completed; Phase 14 remains **NOT VERIFIED / HOLD**.

## 1. Executive result

The reviewed sync path has useful tenant scoping at several layers: store-scoped Outbox queries and mappings, explicit store checks in the Change Feed parser, owner validation before initial cloud linking, and server-side membership checks in snapshot and incremental-feed RPCs. Account access is also enforced at the database membership boundary, not only by the UI.

The audit nevertheless found concrete unresolved items that must remain visible in the final acceptance record:

1. **Variant dependency scheduling gap (source finding):** `getSyncEventDependencies` does not gate `productVariant.created` on its parent product mapping. Its shared line dependency helper checks product IDs only and does not add `variantId` mappings for sale, purchase, and return lines. The worker later calls `requireRemoteId(..., 'productVariant', ...)` while building those RPC payloads. Thus missing variant mappings are discovered during RPC preparation rather than by the dependency scheduler. The current conservative error classifier treats unrecognized missing-mapping messages as transient, so the event is retained/retried, but it may incur avoidable retries and queue delay. **No automatic data loss is inferred; this is a scheduling/observability gap requiring a source fix and focused tests in a separately scoped follow-up.**
2. **Party update events are not supported:** the event model and worker currently support `customer.created` and `supplier.created`, not `customer.updated` or `supplier.updated`. No cross-device optimistic update contract should be assumed for those entities. Any addition needs an explicit event/RPC design and conflict behavior.
3. **Authorization test breadth is incomplete:** existing SQL tests provide useful boundary evidence, but the inspected cross-store RPC test exercises only selected sale, purchase and expense paths; account-gate and admin tests cover their own specific cases. They do not prove authorization and replay isolation for all 21 outbound event routes. Gate H remains open pending a per-RPC authorization matrix and isolated execution.
4. **Variant creation remains partial:** `productVariant.created` maps an existing local variant identity on replay but lacks the durable request fingerprint/result contract needed to prove same-key/different-payload rejection. F14-04 continues to block variant update/archive before their unsafe maintenance RPCs.

These findings are not grounds to alter accounting behavior or production data in this task.

## 2. Path-by-path static audit

### 2.1 Outbound queue and worker

Reviewed:
- `src/data/syncOutbox.ts`
- `src/data/syncWorker.ts`
- `src/data/syncErrors.ts`
- `src/data/syncDependencies.ts`
- `src/data/syncEntityMap.ts`
- `src/data/db.ts`

Static observations:
- Outbox enqueue and lookup use store + idempotency key; claim/renew/ack/release are scoped to the event ID and lease token.
- A lease renewal requires a processing row, matching token and unexpired lease. Ack/release also fence by token and expiry.
- Worker heartbeat is scheduled during dependency checking and remote RPC work; it stops and awaits an in-flight renewal before acknowledgement.
- Event ID, payload and idempotency key remain the retry identity. This is at-least-once delivery, not exactly-once transport.
- The worker routes 21 supported event types. Variant update/archive are present in the type/allowlist but hit the F14-04 fail-closed branch before RPC.
- Pull is withheld while pending/processing Outbox rows remain. If only terminal conflicts remain, pull can proceed; rows explicitly referenced by conflict payloads are pinned locally.
- Missing mappings are checked before RPC only for dependencies declared by `syncDependencies.ts`; see the variant scheduling gap above.

### 2.2 Entity mappings and tenant identity

Reviewed:
- `src/data/syncEntityMap.ts`
- `src/data/applyStoreChanges.ts`
- `supabase/migrations/202612080002_sync_entity_mappings.sql`
- `supabase/migrations/202612080024_allow_device_identity_mappings.sql`
- `supabase/migrations/20261208190324_allow_multiple_device_local_ids_per_remote_entity.sql`
- `supabase/migrations/202612090005_product_variant_sync_create.sql`

Static observations:
- Local mapping reads/writes use composite store + entity type + local/remote identity indexes.
- Server mapping constraints scope local identity to store and entity type. A later migration permits multiple device-local IDs to point to one remote entity, which is required for multi-device local identity.
- The variant-create RPC creates the variant and mapping in one transaction and checks store membership plus owner/manager role. Its existing-mapping replay behavior does not compare a durable request fingerprint.
- The snapshot identity mapping trigger migration predates product variants; the later variant-create RPC owns variant mapping creation. Do not infer that the older trigger's identity list covers variants.

### 2.3 Initial cloud link and snapshot boundary

Reviewed:
- `src/data/cloudStore.ts`
- `src/data/syncWorker.ts`
- `supabase/migrations/202612080022_store_snapshot_rpc.sql`
- `supabase/migrations/202612100002_phase10_snapshot_request_idempotency.sql`
- `supabase/migrations/20261210084721_phase10_cloud_link_rpc.sql`

Static observations:
- The client requires an authenticated user and checks that the local store owner matches that user before calling the cloud-link RPC.
- The returned store ID, owner ID, active owner membership, owner role, YER currency and protocol version are checked before proceeding.
- Snapshot request identity is derived from the original setup idempotency key and checked for stable retry.
- The initial cloud link is intended for an empty remote store; the client checks the snapshot row count and refuses to upload local business rows into a non-empty remote store.
- The client persists the snapshot checkpoint and cursor in a Dexie transaction before draining the Outbox.
- These are static source and migration findings, not a live first-link or lost-response proof.

### 2.4 Incremental Change Feed

Reviewed:
- `src/data/storeChanges.ts`
- `src/data/applyStoreChanges.ts`
- `supabase/migrations/20261208191440_store_incremental_change_feed.sql`
- `supabase/migrations/202612090003_add_product_variant_sync_capture_and_snapshots.sql`

Static observations:
- The server `read_store_changes` function requires an authenticated user and active store membership for the requested store.
- The client validates requested store identity, page cursor, revision ordering, transaction sequence ordering, entity type and each returned row's store identity.
- The client applies each complete transaction and advances the local cursor inside one Dexie transaction; gaps and failed application do not advance the cursor.
- The database trigger allocates a per-store revision under a row lock and records multiple changes in one database transaction under the same revision.
- Product-variant rows are included by the later variant-aware capture/snapshot migration.
- Conflict pinning is intentionally narrower than a general dependency-aware merge: it protects explicitly referenced local rows and certain child rows, not every derived/related ledger row. Do not describe pinning as full conflict reconciliation.

### 2.5 Account access, store membership and function privileges

Reviewed:
- `src/accessGuard.ts`
- `supabase/migrations/202612080023_enforce_account_access_at_database_boundary.sql`
- `supabase/migrations/202612100001_phase10_security_privilege_closure.sql`
- `supabase/tests/140_account_access_store_gate.test.sql`
- `supabase/tests/190_cross_store_rpc_authorization.test.sql`
- `supabase/tests/210_admin_rpc_authorization.test.sql`

Static observations:
- The UI reads account access through `get_my_account_access`; this is a display/flow check, not the security boundary.
- Database membership helpers require the current authenticated user, active account access and active membership.
- The reviewed account-gate migration protects store membership and direct store creation/update boundaries. The security privilege closure revokes selected anon execution and verifies the intended authenticated grants for its enumerated functions.
- Snapshot and Change Feed RPCs check active membership; catalog/variant maintenance paths apply manager/owner role checks where reviewed.
- Existing SQL tests are useful regression fixtures but are not exhaustive across every supported sync RPC and replay path. A complete authorization matrix remains required.

## 3. Findings register and required disposition

| ID | Finding | Severity / status | Required next action |
|---|---|---|---|
| F12-A | Variant parent/line mappings absent from dependency scheduler | Medium / confirmed source gap | Add variant-aware dependency extraction and tests in a separately authorized source-only task |
| F12-B | Customer/supplier update events absent | Scope gap / confirmed | Decide explicitly whether updates remain unsupported or require new event + RPC + conflict contract |
| F12-C | Cross-store authorization tests cover selected RPCs, not all 21 | High / evidence gap | Build a per-event RPC authorization/replay matrix and run against disposable fixtures |
| F12-D | Variant create lacks full durable request fingerprint/replay | High / partial protection | Keep PARTIAL until F10-05 proves or a separately approved server contract closes it |
| F12-E | Variant update/archive unsafe server contract | High / guarded | Keep F14-04 fail-closed; no client or server bypass |
| F12-F | Conflict pinning does not reconcile every dependent ledger row | Medium / known limitation | Keep explicit conflict resolution and reconciliation requirement; do not auto-merge |
| F12-G | Static review is not live concurrency proof | Release blocker / open | Execute F14-10 and independent-session suites only in isolated disposable environment |

## 4. Acceptance gate impact

- **Gate A:** source structure reviewed; atomic local mutation/Outbox behavior still needs test evidence.
- **Gate B:** 18 RPC paths remain statically receipt-backed as classified in F14-09, not concurrently verified; variant create partial; variant update/archive blocked.
- **Gate C:** no balance or stock reconciliation claim is made; independent-session evidence remains outstanding.
- **Gate D:** conflict-only pull progress and row pinning exist in source; related-ledger reconciliation remains incomplete.
- **Gate E:** lease token fencing and backup lease normalization exist in source; overlap, browser suspension and response-loss replay remain unproven.
- **Gate F:** F14-04 remains active; variant-create partial contract remains open.
- **Gate G:** lock-order design is documented, but actual lock/deadlock behavior remains unproven.
- **Gate H:** database-side membership and selected privilege protections are present; exhaustive per-RPC authorization/replay coverage remains open.
- **Gate I:** all runtime, build and practical device checks remain deferred.

## 5. Next implementation order (not executed by F14-12)

1. Prepare a narrowly scoped source-only change for F12-A: include parent product dependency for `productVariant.created`, and variant dependencies for sale/purchase/return lines wherever the payload carries `variantId`. Add focused unit tests; preserve Outbox identity and accounting payloads.
2. Decide product scope for F12-B. Do not add update event names without a server conflict and idempotency contract.
3. Produce an explicit 21-event authorization matrix: exact RPC, required membership/role, store ownership checks, replay behavior and corresponding SQL test coverage.
4. Keep F12-D/F12-E blocked until separately reviewed server design and F10-05 evidence.
5. Continue to final isolated verification only after the implementation preparation work is complete.

## 6. Boundaries and verification

- This F14-12 task is read-only source/migration review plus documentation.
- No source implementation, `src/domain/`, SQL, migration, Supabase project, or production database changes.
- No live database sessions, production queries, test runs, lint, typecheck, build or device trials.
- No change to the eight existing stores or ten accounts.
- F14-04 remains unchanged.
- No merge to master, no Vercel deployment.
- Master must remain at `6fb9c4a05ec6709485b6fbd39ad181248fc30252`.

**Conclusion:** F14-12 closes the documentation gap by recording the actual path boundaries and the confirmed dependency/test-coverage gaps. It does not close those source/security/runtime gaps and does not change Phase 14's **NOT VERIFIED / HOLD** status.
