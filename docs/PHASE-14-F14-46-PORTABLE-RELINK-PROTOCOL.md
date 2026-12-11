# F14-46 — Portable import cloud re-link and reconciliation protocol

**Status: partial implementation in Stage 5; divergent-ledger import remains DESIGN ONLY / HOLD.**  
**Branch:** `feature/phase-14-financial-stock-concurrency-2026-12-10`  
**Required base:** `6fb9c4a05ec6709485b6fbd39ad181248fc30252`  
**Scope:** Read-only protocol design. No SQL, migration, Supabase project, production data, `src/domain/`, or runtime sync behavior is changed by this work.

## 1. Executive decision

A portable offline archive is a transfer of business records, not a transferable cloud identity and not a cloud synchronization checkpoint.

The current portable import must remain **local-only / pending-link** after import. The existing first-link path must not be reused for it, and the imported data must never be pushed through the ordinary Outbox as a way to reconstruct a cloud store.

A future cloud continuation requires a separately authorized import/reconciliation protocol with an explicit server-side import session, immutable source manifest, staging, conflict report, owner approval, and an atomic commit boundary. Until that exists and is independently tested, no automatic cloud link, push, pull, merge, or overwrite is allowed.

## 2. Evidence from the current implementation

The following current contracts make a direct reuse unsafe:

1. `createPortableOfflineBackup()` exports the 26 portable business tables and excludes `syncOutbox`, `syncEntityMappings`, `syncCursors`, and `operationIntents`.
2. Portable store rows are rewritten to `syncStatus='pending_link'`; `ownerUserId` and `syncBootstrap` are removed. The setup-opening marker is also removed.
3. `processStoreSync()` permits first cloud link only when it finds the original durable setup-opening operation. If it is absent, it returns without push or pull and leaves Outbox unchanged.
4. `linkPendingCloudStore()` requires a current authenticated user matching the local `ownerUserId`, requires the original setup idempotency key, and validates the server owner membership and YER currency.
5. The existing first-link checkpoint expects the server snapshot to contain exactly the store row (`total_rows === 1`). A previously linked source store already has business rows, so this is not a valid import/reattach contract.
6. The source's local-to-remote entity mappings are intentionally not exported. The destination therefore cannot safely assume that a preserved local UUID is also the server UUID for every product, customer, invoice, debt, movement, or employee record.
7. `hydrateEmptyStoreFromSnapshot()` is an empty-destination hydration path, not a reconciliation engine for a database already populated by a portable archive.
8. The current snapshot/feed cursor is tied to a server revision boundary. A portable file does not carry a valid destination cursor and must not invent one.

**Conclusion:** The portable archive is currently a standalone offline copy. It is not safe to relink it to the source cloud store through the existing onboarding path.

## 3. Required product semantics

The future UI must distinguish three operations:

- **Same-device recovery:** restore all 30 local tables and preserve that browser's identity, mappings, cursor, and Outbox under the existing same-device safeguards.
- **Portable offline transfer:** move the 26 business tables to an empty destination. The result remains local-only until an explicit future import workflow is approved.
- **Cloud continuation/import:** a new server-authorized workflow that stages and reconciles a portable archive against a clearly selected cloud store. This is not ordinary device linking and must not silently turn an offline copy into a second active writer.

The UI must never label portable import as “استعادة المزامنة” or imply that cloud continuation has completed merely because the file passed checksum validation.

## 4. Non-negotiable invariants

### 4.1 Identity and authorization

- The authenticated identity must be obtained from the verified Supabase Auth session on the server side for every privileged step. Client-provided owner IDs, role labels, user metadata, and archive fields are never authorization evidence.
- The user must have an active owner membership for the selected target store. A store ID or UUID inside the archive is not proof of ownership.
- The target store must be explicitly selected and shown with its name and identity before staging.
- Never transfer the source browser/device ID, source auth user ID, source sync cursor, source snapshot checkpoint, or source entity mappings as authority.
- Never reassign an existing store's owner as a side effect of import.
- Never create a new owner membership solely because the archive claims an owner.

### 4.2 Ledger and inventory integrity

- Never replay historical sales, purchases, payments, returns, cancellations, stock adjustments, employee ledger movements, or cash movements as new Outbox events.
- Never synthesize a new idempotency key for a historical business operation.
- Preserve append-only financial and stock history; corrections must use the existing explicit reversal/cancellation semantics, not delete-and-reinsert shortcuts.
- A checksum proves file integrity only. It does not prove freshness, ownership, authenticity, completeness, or consistency with the cloud.
- The server must independently validate integer-safe YER amounts, quantities, references, store ownership, and all ledger-specific invariants. Client validation is defense in depth, not authority.
- Never merge two ledgers by adding balances or summing movements without a formally defined reconciliation rule. Opening balances, debt balances, cash, and stock valuation must not be double-counted.

### 4.3 Sync safety

- No ordinary Outbox processing before a server-issued import commit receipt and a fresh, server-defined baseline are durably recorded locally.
- No feed pull into the imported database before the target store identity, entity mapping namespace, and cursor boundary are established atomically.
- No cursor may be guessed from archive export time, local timestamps, max IDs, or a client-supplied revision.
- No second active writer may be enabled while staging or conflict resolution is incomplete.
- Any uncertain timeout must be retried using the same durable import-session key; a changed payload with the same key must be rejected.

## 5. Proposed future protocol (design, not implementation)

### Stage A — Prepare and inspect locally

1. User signs in and selects a cloud store they actively own.
2. App validates the portable archive envelope, exact manifest/table set, checksum, row ownership, foreign keys, and all supported record shapes.
3. App computes a deterministic archive manifest: format/manifest versions, table counts, per-table canonical digests, store metadata, and source export timestamp. This manifest is descriptive, not an authorization token.
4. App warns that the archive may be older than the cloud and that checksum validity does not prove freshness.
5. No cloud writes occur in this stage.

### Stage B — Create a server-side import session

A future dedicated RPC/API must:
- derive the authenticated user from the verified session;
- verify active owner membership and target store scope;
- accept a client-generated durable import request key and a canonical manifest digest;
- create or replay one immutable import session scoped to target store + authenticated owner + request key;
- reject reuse of the same request key with a different manifest;
- return a server-generated session ID, target store ID, current server revision, expiry, and protocol version;
- enforce explicit state transitions and expiry; and
- leave the authoritative business tables untouched.

The import session must be inaccessible to other users and stores. Any privileged server function requires a dedicated security review, narrowly scoped execution grants, explicit auth checks, and RLS/access-control tests. Do not use user-editable JWT metadata for authorization.

### Stage C — Stage and validate

1. Upload archive rows into isolated staging records, never directly into live ledger tables.
2. Every staged row is scoped to the import session and target store; server-side limits cap archive size, row count, nesting, and upload duration.
3. Server validates exact table manifest, per-table counts/digests, integer money/quantity constraints, references, duplicate IDs, cross-table ownership, and supported schema/protocol version.
4. Server computes a reconciliation report against the current target store. It must identify at least:
   - target store empty vs already populated;
   - duplicate/overlapping business identities;
   - cloud-only rows and archive-only rows;
   - changed records on both sides;
   - financial/stock movement overlap;
   - debt, cash, inventory, and employee-ledger differences;
   - unsupported or unknown record families.
5. Staging must be resumable and idempotent. Partial upload never becomes visible as live business data.

### Stage D — Human decision and conflict policy

- If target store is not empty, default disposition is **HOLD**. No automatic merge.
- A report may classify exact identical records, cloud-only records, archive-only records, and divergent records, but classification is not permission to merge.
- Any overlap in financial/stock history, identity ambiguity, missing references, unsupported schema, unknown movement type, or unprovable ordering blocks commit.
- A “replace cloud with archive” operation is not part of this protocol. It would require a separate, explicit migration product with independent authorization and rollback design.
- A future “create a separate new cloud store from archive” option is also not implied: it requires a dedicated atomic ledger-import contract and new store identity strategy.
- User confirmation must summarize the exact target store, source export time, row counts, differences, and irreversible effects.

### Stage E — Atomic commit and new-device baseline

Only after all gates pass and the owner approves:
- server commits staged rows through a dedicated, atomic, audited import operation;
- server records a durable import receipt and resulting store revision;
- repeated commit with the same session/request key returns the same receipt; changed manifest or payload is rejected;
- no normal per-operation Outbox events are generated for historical rows;
- server returns the authoritative canonical snapshot/baseline or a server-issued cursor tied to the committed import revision;
- destination writes local business rows, entity mappings, cursor, store state, and import receipt in one Dexie transaction;
- store remains sync-disabled if local persistence fails or server receipt cannot be verified;
- ordinary sync is enabled only after the server receipt and local baseline are both verified.

The exact import identity model (preserve IDs vs allocate new server IDs and create mappings) must be decided before implementation. It must not be inferred from current UUID coincidences. The server must provide the authoritative mapping result.

### Stage F — Recovery and rollback

- Every stage has an explicit durable state: prepared, uploading, staged, validated, awaiting_owner_approval, committed, locally_applied, expired, rejected, or needs_review.
- Server commit is idempotent and immutable; a client timeout after commit must retrieve the same receipt, not recommit.
- Local application is one atomic Dexie transaction. Failure leaves the destination unchanged and sync disabled.
- A committed server import with a lost client response is recovered by reading the same import session/receipt.
- Staging expiry removes only uncommitted staging data; it must never delete or mutate live ledger rows.
- No user-facing “retry from scratch” may create a new key after an uncertain commit.

## 6. Decisions that must be made before implementation

These are unresolved product/data decisions; they are not to be guessed in code:

1. **Target semantics:** continue the existing cloud store, or create a separate new cloud store. These are different products and must not share an ambiguous button.
2. **Authority:** whether the cloud or portable archive is authoritative when they differ. Default is no merge / HOLD.
3. **Identity strategy:** preserve source entity IDs under a dedicated import namespace, or allocate new server IDs and return a complete mapping. UUID shape alone is not sufficient.
4. **History semantics:** whether historical records are imported as original immutable history or represented through a separately audited opening-balance conversion. Never do both.
5. **Freshness evidence:** how to prove the source archive's relationship to a known server revision. The current portable archive deliberately omits the source cursor and mappings, so it cannot prove this today.
6. **Concurrent activity:** whether the target store is frozen during final validation/commit, or whether a revision compare-and-swap rejects any cloud change since staging began.
7. **Multi-store archive:** whether a file containing multiple stores is allowed to target one cloud store. Default recommendation: one archive/store per import session; reject mixed-store sessions.
8. **Operational limits:** maximum rows, file size, staging retention, retry window, and support/recovery procedure.

## 7. Acceptance and isolated test plan

No test is executed against production. A future implementation must pass all of the following in a disposable isolated Supabase/PostgreSQL project and browser test environment:

### Authorization and isolation
- unauthenticated prepare/upload/validate/commit rejected;
- authenticated non-member rejected;
- active member without owner role rejected;
- owner of another store cannot inspect or mutate session;
- archive owner fields and user metadata cannot grant access;
- cross-store staging row injection rejected;
- expired session cannot commit.

### Idempotency and concurrency
- same request key + same manifest returns the same session/receipt;
- same key + changed manifest rejected;
- two concurrent prepare calls create one session;
- duplicate chunk upload is idempotent;
- concurrent commit calls produce one committed import and one receipt;
- commit followed by lost response recovers same receipt;
- concurrent cloud mutation during staging causes revision-CAS rejection or an explicitly tested freeze policy.

### Financial and inventory invariants
- no duplicate sale/purchase/payment/return/cancellation/cash movement/stock movement/employee ledger entry;
- totals, debt balances, cash balances, stock quantities, stock values, and employee balances reconcile exactly before and after;
- integer YER amounts and safe integer quantities only;
- no negative or orphan references unless the domain explicitly permits them;
- no historical operation is emitted into Outbox as a new live operation.

### Local apply and sync activation
- invalid/missing mapping or receipt leaves destination unchanged;
- Dexie transaction abort leaves destination unchanged;
- cursor is exactly the server-issued post-commit baseline;
- no pull/push before local receipt + mapping + cursor commit;
- restart after server commit but before local apply recovers same receipt;
- restart after local apply but before UI acknowledgement does not duplicate import;
- old-client/protocol mismatch remains fail-closed.

### Negative/hold cases
- non-empty target without a supported merge contract is HOLD;
- checksum-valid but stale archive is not treated as fresh;
- unknown table/entity/version rejected;
- missing variant, employee, debt, line, or movement reference rejected;
- two different local IDs claiming one remote entity rejected;
- any unresolved financial or inventory difference blocks commit.

## 8. Current release disposition

- Portable export/import remains a local-only transfer feature.
- Imported stores remain `pending_link` with no owner ID, setup marker, sync cursor, mapping, Outbox, or operation-intent state from the source.
- Existing `processStoreSync()` fail-closed behavior is intentional and must remain.
- Do not call `linkPendingCloudStore()` for portable imports.
- Do not synthesize a setup-opening operation, setup idempotency key, snapshot request key, or cursor to bypass the guard.
- Do not add SQL/migrations or change production Supabase without a separately authorized implementation task.
- Phase 14 remains **NOT VERIFIED / HOLD** pending implementation, isolated database tests, multi-session concurrency proof, and final acceptance review.

## Stage 5 implementation update
The pre-hydration `/review-legacy` route and Settings provide checksum validation, owned-store comparison, bounded per-record diagnostics, report export and explicit cloud-only continuation while the original archive remains separate. A private RLS-enabled durable review-case registry now exists on the approved live database (migration ledger 20261211183454); it is owner/account scoped, revision-bound, expiry-limited, idempotent including concurrent aliases, and returns `allowsImport=false`. The actual PWA export/compare/receipt and same-device recovery scenarios passed run 48847839656, and concurrent registration passed in run 48848509065. This registry does not upload staged business rows, validate every historical ledger reference, merge divergent records, approve import, create a destination cursor or activate historical synchronization. Sections 5 C–F and unresolved authority/identity/history choices still apply to any future divergent-ledger import. No automatic historical replay or destructive replacement is authorized by this update.

## Owner decision for this project
Current historical financial records are personal, not customer records; owner permits discarding them. Adopt cloud-authoritative continuation without importing divergent historical ledgers for this project. This does not permit blanket deletion of live records or future tenant data. Explicit local reset may remove an unchanged, ownerless imported portable copy only after current cloud owner verification and exact archive validation; preserve original file and changed/queued/linked records. General-purpose historical ledger merge is outside the scoped Stage 5 requirement and remains unsupported.
